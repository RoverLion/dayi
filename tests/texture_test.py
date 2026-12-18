"""使用模拟还原结果检查头像细节的作用区域，不加载模型权重。"""

import unittest
from unittest.mock import Mock

import numpy as np
from PIL import Image

from service.identity import FaceRestorer, SIZE, SPAN, projection, recover_detail


class PortraitTextureTest(unittest.TestCase):
    def test_large_natural_portrait_limits_harsh_cheek_grain_without_softening_eyes(self):
        data = dict(model="女模", yaw=0, framing="upper", strength="natural")
        size = (768, 1152)
        cx, cy, scale = projection(data, *size)
        ref = np.full((576, 576, 3), [207, 174, 151], np.uint8)
        # 同样的局部亮度起伏置于眼部和双颊。细节对比度不应随皮肤处理扩散到眼睑。
        for row in [.012, .029]:
            for side in [-1, 1]:
                x = round((.5 + (side * .022 - .003) / SPAN) * 576)
                y = round((.5 + row / SPAN) * 576)
                ref[y-9:y+10, x-10:x+10:4] -= 20
        frame = Image.new("RGB", size, (207, 174, 151))
        output = np.asarray(recover_detail(frame, Image.fromarray(ref), data))

        def contrast(side, row):
            x = round(cx + (side * .022 - .003) * scale)
            y = round(cy + row * scale)
            return np.ptp(output[y-4:y+5, x-6:x+7, 1])

        for side in [-1, 1]:
            cheek = contrast(side, .029)
            eye = contrast(side, .012)
            self.assertGreater(cheek, 6)
            self.assertLess(cheek, eye)
            self.assertGreater(eye, 16)

    def test_restorer_retains_skin_texture_but_not_at_eye_or_lip(self):
        # 让模拟模型抹平所有细纹，比较实际保留的明暗差。眼唇区域仍使用原修复比例。
        restorer = FaceRestorer.__new__(FaceRestorer)
        restorer.model = Mock(return_value=[np.zeros((1, 3, 512, 512), np.float32)])
        face = np.full((SIZE, SIZE, 3), [205, 164, 148], np.uint8)
        face[:, ::2] += 12
        for model in ["女模", "男模"]:
            restored = restorer(face, dict(yaw=0, model=model))

            def contrast(x, y):
                cx = round(SIZE * .485 + x * SIZE / SPAN)
                cy = round(SIZE * .518 + (y - .004) * SIZE / SPAN)
                return np.ptp(restored[cy, cx-2:cx+2, 1])

            for x, y in [(0, -.013), (.022, .029), (-.022, .029)]:
                self.assertGreaterEqual(contrast(x, y), 9)
            for x, y in [(.017, .012), (0, .041)]:
                self.assertIn(contrast(x, y), [6, 7])
        self.assertEqual(restorer.model.call_count, 2)

    def test_crown_needs_two_dark_images_and_preserves_color(self):
        data = dict(model="女模", yaw=0, framing="upper", strength="natural")
        size = (768, 1152)
        cx, cy, scale = projection(data, *size)
        # 位于原五官蒙版之外，仍属于发顶内部。
        x = round(cx + .023 * scale)
        y = round(cy - .069 * scale)
        patch = np.s_[y-4:y+4, x-8:x+8]

        def sample(base, source, **options):
            ref = np.full((SIZE, SIZE, 3), source, np.uint8)
            ref[:, ::3] += 18
            frame = Image.new("RGB", size, base)
            result = recover_detail(frame, Image.fromarray(ref), {**data, **options})
            self.assertEqual(result.size, size)
            self.assertEqual(result.getpixel((0, 0)), base)
            self.assertEqual(result.getpixel((round(cx), round(cy + .071 * scale))), base)
            return np.asarray(result)[patch].astype(int) - base

        dark, warm = (43, 34, 29), (211, 167, 146)
        diff = sample(dark, 28)
        self.assertGreater(diff.max(), 2)
        self.assertLess(diff.min(), -2)
        self.assertLessEqual(abs(diff).max(), 8)
        np.testing.assert_array_equal(diff[..., 0], diff[..., 1])
        np.testing.assert_array_equal(diff[..., 1], diff[..., 2])
        for untouched in [sample(warm, 28), sample(dark, 155), sample(dark, 28, personal=True)]:
            self.assertFalse(untouched.any())

    def test_flat_regions_gain_no_texture(self):
        for color in [(202, 168, 146), (41, 33, 27)]:
            data = dict(model="男模", yaw=0, framing="upper", strength="natural")
            frame = Image.new("RGB", (768, 1152), color)
            ref = Image.new("RGB", (SIZE, SIZE), color)
            result = recover_detail(frame, ref, data)
            self.assertEqual(result.getextrema(), tuple((v, v) for v in color))
