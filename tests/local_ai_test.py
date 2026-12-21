"""离线验证输入限制、机位与单品提示，不加载权重。"""

from collections import OrderedDict
import base64
import io
import unittest
from unittest.mock import patch, Mock

import numpy as np
from PIL import Image
from service.local_ai import decode_request, recover_accessories
from service.local_ai import CACHE_LIMIT, CACHE_TTL, PREFIX, Busy, Studio, cache_key, decode_input, prompt_for, settings
from service.identity import (SIZE, FaceRestorer, PortraitGuide, match_head_light, portrait_prompt,
                              head_input, projection, recover_detail, reference_key)


def body():
    buf = io.BytesIO()
    Image.new("RGBA", (640, 960), "white").save(buf, "PNG")
    return dict(guide=PREFIX + base64.b64encode(buf.getvalue()).decode(),
                model="女模", yaw=0, framing="full", strength="natural",
                items=[{"slot": "上衣", "asset": 0}, {"slot": "下装", "asset": 4},
                       {"slot": "鞋履", "asset": 8}])


def head_uri(color="white", size=(512, 512), mode="RGB"):
    buf = io.BytesIO()
    Image.new(mode, size, color).save(buf, "PNG")
    return PREFIX + base64.b64encode(buf.getvalue()).decode()


class LocalInputTest(unittest.TestCase):
    def test_closeup_contract(self):
        data, image = decode_request(dict(body(), headGuide=head_uri("red"), styled=True))
        self.assertEqual(data["head"].size, (512, 512))
        self.assertEqual(image.size, (640, 960))
        self.assertEqual(tuple(head_input(image, data)[SIZE // 2, SIZE // 2]), (255, 0, 0))
        other, _ = decode_request(dict(body(), headGuide=head_uri("blue"), styled=True))
        self.assertNotEqual(reference_key(data), reference_key(other))
        self.assertNotEqual(cache_key(data, image), cache_key(other, image))
        self.assertNotEqual(reference_key(data), reference_key(dict(data, styled=False)))
        self.assertNotEqual(cache_key(data, image), cache_key(dict(data, styled=False), image))
        collar = data["head"].copy()
        collar.paste("blue", (0, 360, 512, 512))
        changed = dict(data, head=collar)
        self.assertEqual(reference_key(data), reference_key(changed))
        self.assertNotEqual(cache_key(data, image), cache_key(changed, image))
        collar.putpixel((240, 282), (254, 0, 0))
        default = dict(data, styled=False)
        shadow = dict(changed, styled=False)
        self.assertEqual(reference_key(default), reference_key(shadow))
        self.assertNotEqual(cache_key(default, image), cache_key(shadow, image))
        self.assertNotEqual(reference_key(data), reference_key(changed))
        collar.putpixel((240, 230), (254, 0, 0))
        self.assertNotEqual(reference_key(default), reference_key(shadow))
        for field in [dict(personal=True), dict(yaw=106), dict(yaw=254), dict(styled=1),
                      dict(headGuide=None), dict(headGuide=head_uri(size=(511, 512))),
                      dict(headGuide=head_uri(mode="L")), dict(headGuide="file:///tmp/a.png"),
                      dict(head=None), dict(head_hash="untrusted")]:
            with self.subTest(field=list(field)), self.assertRaises(ValueError):
                decode_request({**body(), "headGuide": head_uri(), **field})
        with self.assertRaises(ValueError):
            decode_request(dict(body(), personal=True, styled=True))

    def test_closeup_projection(self):
        data, image = decode_request(dict(body(), headGuide=head_uri("black")))
        for yaw in [0, 30, 90, 255, 330]:
            for tilt in [-.36, .035, .36]:
                view = dict(data, yaw=yaw, tilt=tilt)
                x, y, scale = projection(view, 512, 512, closeup=True)
                self.assertTrue(0 < x < 512 and 0 < y < 512)
                self.assertTrue(1600 < scale < 1900)
                self.assertEqual((x, y, scale), projection(dict(view, framing="upper"), 512, 512,
                                                           closeup=True))
                # 同一三维锚点在裁切后的头像中央，不能随俯仰偏移。
                head = data["head"].copy()
                head.paste("red", (int(x) - 4, int(y) - 4, int(x) + 5, int(y) + 5))
                pixels = head_input(image, dict(view, head=head))
                self.assertGreater(pixels[SIZE // 2, SIZE // 2, 0], 240)

    def test_personal_portrait_avoids_shared_cache(self):
        data = dict(body(), personal=True)
        image = decode_input(data)
        studio = Studio()
        studio.render = Mock(return_value="render")
        for _ in range(2):
            self.assertFalse(studio.refine(data, image, lambda: False, "a", studio.generation)["cached"])
        self.assertFalse(studio.recent)
        self.assertEqual(studio.render.call_count, 2)
        guide = PortraitGuide.__new__(PortraitGuide)
        guide.views = OrderedDict()
        pipe = Mock()
        self.assertIsNotNone(guide.portrait(pipe, image, data, lambda: False))
        pipe.generate.assert_not_called()
        self.assertFalse(guide.views)

    def test_square_neck(self):
        for mode in ("fast", "natural", "faithful"):
            for framing in ("upper", "full"):
                base = dict(body(), strength=mode, framing=framing)
                dress = dict(base, items=[{"slot": "连衣裙", "asset": 15}])
                prompt = prompt_for(dress)
                self.assertIn("square neckline", prompt)
                self.assertIn("puff sleeves", prompt)
                self.assertIn("tiered", prompt)
                self.assertNotIn("belt", prompt)
                self.assertLess(settings(dress)[3], settings(base)[3])

    def test_same_person(self):
        fallback = body()
        self.assertNotEqual(reference_key(fallback), reference_key(dict(fallback, framing="upper")))
        data, image = decode_request(dict(fallback, headGuide=head_uri()))
        key = reference_key(data)
        self.assertEqual(key, reference_key(dict(data, strength="fast", framing="upper", items=[])))
        for field in (dict(yaw=80), dict(tilt=.26), dict(model="男模")):
            self.assertNotEqual(key, reference_key(dict(data, **field)))
        guide = PortraitGuide.__new__(PortraitGuide)
        guide.views = OrderedDict()
        guide.restorer = Mock(side_effect=lambda pixels, _: pixels)
        pipe = Mock()
        pipe.generate.return_value.data = np.full((1, SIZE, SIZE, 3), 132, np.uint8)
        self.assertIsNone(guide.portrait(pipe, image, data, lambda: True))
        self.assertFalse(guide.views)
        a = guide.portrait(pipe, image, data, lambda: False)
        b = guide.portrait(pipe, image, dict(data, framing="upper", items=[]), lambda: False)
        self.assertIs(a, b)
        self.assertIsNot(a, guide.portrait(pipe, image, dict(data, yaw=180), lambda: False))
        self.assertEqual(pipe.generate.call_count, 2)
        self.assertEqual(pipe.generate.call_args.kwargs["width"], SIZE)

        guide.restorer.assert_called_once()

    def test_portrait_prompt(self):
        self.assertIn("looking at camera", portrait_prompt(body()))
        self.assertIn("parted near center", portrait_prompt(dict(body(), model="女模")))
        self.assertNotIn("parted near center", portrait_prompt(dict(body(), model="女模", styled=True)))
        self.assertNotIn("reflecting a window", portrait_prompt(dict(body(), yaw=90)))
        self.assertIn("side profile facing left", portrait_prompt(dict(body(), yaw=270)))
        side = portrait_prompt(dict(body(), yaw=55, model="男模"))
        self.assertIn("short dark hair", side)
        self.assertIn("three quarter view facing right", side)
        self.assertNotIn("looking at camera", side)

    def test_optional_restorer(self):
        path = Mock()
        path.is_file.return_value = False
        restorer = FaceRestorer(path)
        face = np.full((SIZE, SIZE, 3), 83, np.uint8)
        self.assertIs(restorer(face, body()), face)
        restorer.model = Mock(return_value=[np.full((1, 3, 512, 512), .5, np.float32)])
        for fields in [dict(personal=True), dict(yaw=75), dict(yaw=180), dict(tilt=-.36)]:
            self.assertIs(restorer(face, dict(body(), **fields)), face)
        restorer.model.assert_not_called()
        fixed = restorer(face, body())
        self.assertGreater(fixed[SIZE // 2, SIZE // 2, 0], 120)
        np.testing.assert_array_equal(fixed[:40], face[:40])
        self.assertEqual(restorer.model.call_args.args[0][0].shape, (1, 3, 512, 512))
        restorer.model.side_effect = RuntimeError("模拟模型故障")
        self.assertIs(restorer(face, body()), face)
        self.assertIsNone(restorer.model)

    def test_projected_detail(self):
        ref = np.full((SIZE, SIZE, 3), 175, np.uint8)
        ref[SIZE // 2:int(SIZE * .54), int(SIZE * .37):int(SIZE * .44), :] = 38
        for mode in ("full", "upper"):
            for tilt in (-.36, .035, .36):
                data = dict(body(), framing=mode, tilt=tilt)
                w, h, *_ = settings(data)
                for yaw in (0, 180):
                    frame = Image.new("RGB", (w, h), (175, 175, 175))
                    result = recover_detail(frame, Image.fromarray(ref), dict(data, yaw=yaw))
                    self.assertEqual(result.width, w * 2 if mode == "full" else 768)
                    cx, cy, scale = projection(data, *result.size)
                    pixels = np.asarray(result)
                    self.assertTrue((pixels[int(cy + .07 * scale):] == 175).all())
                    self.assertTrue((pixels[:, :int(cx - .1 * scale)] == 175).all())
                    if yaw == 0:
                        self.assertLess(pixels[round(cy + .004 * scale), round(cx - .021 * scale), 0], 100)
                    else:
                        self.assertTrue((pixels == 175).all())

    def test_match_head_light(self):
        def portrait(rgb):
            return np.full((SIZE, SIZE, 3), rgb, np.uint8)
        bright = portrait([220, 176, 159])
        dark = portrait([191, 148, 125])
        dark[0] = [22, 16, 7]
        dark[1] = [138, 138, 138]
        dark[2] = [254, 242, 221]
        original = dark.copy()
        corrected = match_head_light(bright, dark)
        np.testing.assert_array_equal(original, dark)
        np.testing.assert_array_equal(corrected[:3], dark[:3])
        change = corrected[3:].astype(int) - dark[3:]
        self.assertGreater(change.min(), 0)
        self.assertLessEqual(change.max(), 18)
        self.assertTrue(np.all(match_head_light(dark, bright)[3:] < bright[3:]))
        blank = portrait([121, 121, 121])
        np.testing.assert_array_equal(match_head_light(blank, dark), dark)

    def test_head_constraint(self):
        guide = PortraitGuide.__new__(PortraitGuide)
        guide.portrait = lambda *_: Image.new("RGB", (SIZE, SIZE), "gray")
        def encode(batch):
            _, _, h, w = batch[0].shape
            return [np.ones((1, 8, h//8, w//8), np.float32)]
        guide.encoder = encode
        data = body()
        for tilt in (-.36, .035, .36):
            for view in ("upper", "full"):
                case = dict(data, tilt=tilt, framing=view)
                w, h, _, _ = settings(case)
                cx, cy, scale = projection(case, w, h)
                target = Mock(data=np.zeros((1, 4, h//8, w//8), np.float32))
                constraint = guide.constraint(None, None, case, (w, h), lambda: False)
                constraint.apply(target)
                self.assertGreater(target.data[0, 0, int(cy/8), int(cx/8)], .16)
                dy = (np.arange(h//8) * 8 + 4 - cy) / scale
                jaw = target.data[0, 0, (dy > .057) & (dy < .073)]
                self.assertTrue(jaw.size)
                self.assertLess(jaw.max(), .61 * .18215)
                self.assertFalse(np.any(target.data[:, :, int((cy+.09*scale)/8):]))
                self.assertFalse(np.any(target.data[:, :, :, :2]))

    def test_quality_modes(self):
        case = body()
        self.assertEqual(settings(case), (512, 768, 5, .42))
        self.assertEqual(settings(dict(case, strength="faithful")), (512, 768, 5, .30))
        case["strength"] = "fast"
        self.assertEqual(decode_input(case).size, (640, 960))
        self.assertEqual(settings(case), (448, 672, 2, .33))
        self.assertEqual(settings(dict(case, framing="upper")), (384, 576, 2, .32))

    def test_sampling_and_cancel(self):
        studio = Studio()
        data = dict(body(), strength="fast")

        def generate(prompt, source, callback, **kwargs):
            self.assertEqual(studio.progress("a"), dict(stage="encoding", step=0, total=2))
            self.assertFalse(callback(0, 2, None))
            self.assertEqual(studio.progress("a"), dict(stage="denoising", step=1, total=2))
            self.assertEqual(studio.progress("b")["stage"], "waiting")
            self.assertTrue(callback(1, 2, None))
            self.assertEqual(studio.progress("a"), dict(stage="decoding", step=2, total=2))

        studio.pipe = Mock()
        studio.pipe.generate.side_effect = generate
        self.assertIsNone(studio.render(data, decode_input(data), Mock(side_effect=[False, True, True]), "a"))

    def test_recent_bounded_and_expiry(self):
        studio = Studio()
        with patch("service.local_ai.time.monotonic", return_value=0):
            for idx in range(CACHE_LIMIT + 1):
                studio._remember(idx, "image")
            self.assertIsNone(studio._lookup(0))
            self.assertEqual(studio._lookup(1), "image")
            studio._remember(CACHE_LIMIT + 1, "more")
            self.assertIsNone(studio._lookup(2))
            studio._remember(3, "new")
            studio._remember(CACHE_LIMIT + 2, "last")
            self.assertEqual(studio._lookup(3), "new")
            self.assertEqual(len(studio.recent), CACHE_LIMIT)
        with patch("service.local_ai.time.monotonic", return_value=CACHE_TTL - 1):
            self.assertEqual(studio._lookup(1), "image")
        with patch("service.local_ai.time.monotonic", return_value=CACHE_TTL):
            self.assertIsNone(studio._lookup(1))

    def test_cache_key_includes_whole_view(self):
        data = body()
        image = decode_input(data)
        key = cache_key(data, image)
        altered = dict(data, regenerate=True, items=data["items"][::-1], tilt=.035)
        self.assertEqual(key, cache_key(altered, decode_input(altered)))
        for fields in (dict(yaw=90), dict(tilt=.12), dict(model="男模"), dict(strength="fast"),
                       dict(framing="upper"), dict(items=[{"slot": "上衣", "asset": 2}])):
            self.assertNotEqual(key, cache_key(dict(data, **fields), image))
        image.putpixel((639, 959), (254, 255, 255))
        self.assertNotEqual(key, cache_key(data, image))

    def test_refresh_uses_new_seed_and_replaces_previous(self):
        data = body()
        image = decode_input(data)
        studio = Studio()
        studio.pipe = Mock()
        studio.identity = Mock()
        studio.identity.constraint.return_value.reference = Image.new("RGB", (SIZE, SIZE), "gray")
        studio.pipe.generate.side_effect = [
            Mock(data=np.full((1, 96, 64, 3), level, np.uint8)) for level in (125, 215)]

        def run(**overrides):
            return studio.refine(dict(data, **overrides), image, lambda: False, "a", studio.generation)

        first = run()
        self.assertFalse(first["cached"])
        self.assertTrue(run(items=data["items"][::-1])["cached"])
        with patch("service.local_ai.secrets.randbelow", return_value=57):
            fresh = run(regenerate=True)
        self.assertFalse(fresh["cached"])
        self.assertNotEqual(first["image"], fresh["image"])
        self.assertEqual(run(), dict(image=fresh["image"], seconds=0, cached=True))
        self.assertEqual([call.kwargs["rng_seed"] for call in studio.pipe.generate.call_args_list],
                         [42, 100])
        refs = [reference_key(call.args[2]) for call in studio.identity.constraint.call_args_list]
        self.assertEqual(refs, [reference_key(data)] * 2)
        self.assertEqual(len(studio.recent), 1)

    def test_failed_or_cancelled_refresh_keeps_cache(self):
        data = body()
        image = decode_input(data)
        studio = Studio()
        studio.render = Mock(side_effect=["first", RuntimeError("模拟失败"), None, "late"])
        def run(refresh=False, cancelled=lambda: False):
            return studio.refine(dict(data, regenerate=refresh), image, cancelled, "a", studio.generation)
        self.assertEqual(run()["image"], "first")
        with self.assertRaises(RuntimeError):
            run(True)
        self.assertIsNone(run(True))
        self.assertIsNone(run(True, Mock(side_effect=[False, True])))
        self.assertEqual(run(), dict(image="first", seconds=0, cached=True))
        self.assertFalse(studio.busy)

    def test_clear_during_inference(self):
        data = body()
        image = decode_input(data)
        studio = Studio()
        studio.identity = Mock(views=OrderedDict([(1, "ref")]))
        def render(_, __, obsolete, job):
            with self.assertRaises(Busy):
                studio.refine(data, image, lambda: False, "b", 0)
            studio.clear()
            self.assertTrue(obsolete())
            return "late"
        studio.render = render
        self.assertIsNone(studio.refine(data, image, lambda: False, "a", 0))
        self.assertIsNone(studio.refine(data, image, lambda: False, "b", 0))
        self.assertFalse(studio.identity.views)
        self.assertFalse(studio.recent)
        studio.render = Mock(return_value="fresh")
        self.assertFalse(studio.refine(data, image, lambda: False, "c", 1)["cached"])
        studio.clear()
        self.assertFalse(studio.recent)

    def test_clothing_and_view(self):
        case = body()
        self.assertEqual(decode_input(case).size, (640, 960))
        for angle, heading in [(0, "front view"), (90, "profile facing right"),
                               (180, "back view"), (270, "profile facing left")]:
            text = prompt_for(dict(case, yaw=angle))
            self.assertIn(heading, text)
            self.assertIn("cardigan", text)
            self.assertIn("loafers", text)
        near = prompt_for(dict(case, framing="upper", model="男模"))
        self.assertNotIn("loafers", near)
        self.assertIn("waist up", near)
        self.assertIn("East Asian man", near)

    def test_stripes_and_upload_strength(self):
        for mode in ("fast", "natural", "faithful"):
            base = dict(body(), strength=mode, yaw=12, framing="upper")
            stripe = dict(base, items=[{"slot": "上衣", "asset": 3}])
            custom = dict(base, items=[{"slot": "上衣", "color": "红", "fabric": "棉"}])
            self.assertIn("horizontal stripes", prompt_for(stripe))
            self.assertIn("red cotton top", prompt_for(custom))
            self.assertNotIn("stripes", prompt_for(custom))
            self.assertLess(settings(stripe)[3], settings(base)[3])
            self.assertEqual(settings(stripe), settings(custom))

    def test_oxford_preserves_collar_and_pocket(self):
        for mode in ("fast", "natural", "faithful"):
            base = dict(body(), strength=mode)
            oxford = dict(base, items=[{"slot": "上衣", "asset": 1}])
            self.assertEqual(settings(oxford)[:3], settings(base)[:3])
            self.assertLess(settings(oxford)[3], settings(base)[3])
            self.assertIn("pointed collar", prompt_for(oxford))
            self.assertIn("chest patch pocket", prompt_for(oxford))
            self.assertIn("six buttons", prompt_for(oxford))

    def test_accessory_visibility(self):
        case = dict(body(), items=[dict(slot="包袋", asset=10), dict(slot="鞋履", asset=9)])
        prompt = prompt_for(case)
        self.assertIn("single arched handle", prompt)
        self.assertIn("dark rubber outsoles", prompt)
        personal = prompt_for(dict(case, items=[dict(slot="包袋", color="蓝"), dict(slot="鞋履")]))
        self.assertNotIn("burgundy", personal)
        self.assertNotIn("rubber", personal)
        # 模拟手指在提手正中、裤脚在鞋面上方，标记只覆盖实际可见的部分。
        guide = Image.new("RGBA", (640, 960), (180, 180, 180, 255))
        guide.paste((96, 30, 34, 249), (328, 430, 423, 500))
        guide.paste((218, 167, 123, 255), (358, 430, 376, 454))
        guide.paste((40, 40, 40, 252), (205, 912, 275, 926))
        blob = io.BytesIO()
        guide.save(blob, "PNG")
        case["guide"] = PREFIX + base64.b64encode(blob.getvalue()).decode()
        image = decode_input(case)
        self.assertEqual(image.mode, "RGBA")
        self.assertNotEqual(cache_key(case, image), cache_key(case, image.convert("RGB")))
        for width in (384, 896, 1024):
            frame = Image.new("RGB", (width, width * 3 // 2), "white")
            def red(x, y):
                return frame.getpixel((round(x * width / 640), round(y * width / 640)))[0]
            recover_accessories(frame, image.convert("RGB"), image.getchannel("A"), case["items"])
            self.assertLess(red(340, 470), 120)
            self.assertLess(red(225, 919), 70)
            self.assertEqual(red(367, 440), 255)
            self.assertEqual(red(225, 906), 255)
            self.assertEqual(red(320, 105), 255)

    def test_private_item(self):
        case = dict(body(), items=[{"slot": "上衣", "color": "蓝secret", "fabric": "纯棉"}])
        self.assertEqual(decode_input(case).mode, "RGB")
        text = prompt_for(case)
        self.assertIn("blue cotton top", text)
        self.assertIn("shorts", text)
        self.assertNotIn("secret", text)

    def test_reject_unknown_inputs(self):
        for fields in (dict(tilt=True), dict(tilt=.361), dict(tilt="0"), dict(tilt=float("nan")),
                       dict(regenerate="true"), dict(regenerate=1), dict(regenerate=None), dict(personal=1), dict(personal=None),
                       dict(prompt="x"), dict(portrait="x"), dict(yaw=True), dict(yaw=360),
                       dict(guide="https://example.invalid/"), dict(guide=PREFIX + "YQ=="),
                       dict(model="白模"), dict(strength="x"), dict(framing="raw"),
                       dict(items=[]), dict(items=[{"slot": "上衣", "asset": 16}]),
                       dict(items=[{"slot": "上衣", "photo": "x"}])):
            with self.subTest(fields=fields), self.assertRaises((ValueError, OSError)):
                decode_input(dict(body(), **fields))


if __name__ == "__main__":
    unittest.main()
