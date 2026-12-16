"""按当前三维镜头生成局部人物参考，在整幅画面解码前后约束头部特征。"""

from collections import OrderedDict
from dataclasses import dataclass
import math

import numpy as np
import openvino as ov
from PIL import Image, ImageFilter


@dataclass(frozen=True)
class Identity:
    revision: str
    seed: int
    description: str


# 仅支持随应用发布的模型。人物版本独立于身材、服装和机位。
PRESETS = {
    "女模": Identity("dayi-woman-v4", 13, "adult East Asian woman, long dark brown hair"),
    "男模": Identity("dayi-man-v4", 37, "adult East Asian man, short dark hair, clean shaven"),
}
SIZE = 288
SPAN = .226
GROUND = (235, 233, 228)


def reference_key(data):
    return PRESETS[data["model"]].revision, data["yaw"], round(data.get("tilt", .035), 3)


def projection(data, width, height):
    # 对应 studio.ts 的转台、俯仰、焦点和透视除法。单位为归一化人体高度。
    upper = data["framing"] == "upper"
    angle, tilt = math.radians(data["yaw"]), data.get("tilt", .035)
    x = -.003 * math.cos(angle) - .005 * math.sin(angle)
    z = -.005 * math.cos(angle) + .003 * math.sin(angle)
    y = .424
    depth = y * math.sin(tilt) + z * math.cos(tilt)
    scale = height * .88 * (1.91 if upper else 1) / (1 - .355 * depth)
    row = y * math.cos(tilt) - z * math.sin(tilt) - (.222 if upper else 0)
    return width / 2 + scale * x, height / 2 - scale * row, scale


def fade(start, end, x):
    t = np.clip((x - start) / (end - start), 0., 1.)
    return t * t * (3 - 2 * t)


def head_input(image, data):
    cx, cy, scale = projection(data, *image.size)
    r = scale * SPAN / 2
    crop = image.transform((SIZE, SIZE), Image.Transform.EXTENT, (cx-r, cy-r, cx+r, cy+r),
                           Image.Resampling.BICUBIC, fillcolor=GROUND)
    # 让衣领以下渐隐，保持下颌、耳朵和发际线。越界处沿用摄影棚底色。
    y, x = np.ogrid[:SIZE, :SIZE]
    edge = fade(.083, .062, (y / SIZE - .5) * SPAN)
    edge = edge * fade(.109, .083, abs(x / SIZE - .5) * SPAN)
    rgb = np.asarray(crop, dtype=np.float32)
    return (GROUND + (rgb - GROUND) * edge[..., None]).astype(np.uint8)


def match_head_light(guide, generated):
    """按同机位三维肤色修正预设头像的曝光漂移，保留原有高光和五官。"""
    y, x = np.ogrid[:SIZE, :SIZE]
    face = ((x / SIZE - .5) / .19) ** 2 + ((y / SIZE - .51) / .20) ** 2 < 1
    source = guide.astype(np.float32)
    result = generated.astype(np.float32)

    def midtones(rgb):
        r, g, b = rgb.transpose(2, 0, 1)
        return (r > b + 8) & (r > g) & (g > 65) & (r < 248)

    skin = midtones(source) & midtones(result)
    sample = skin & face
    if sample.sum() < 480:
        return generated
    # 使用明亮中间调，避开瞳孔、眉毛和背光一侧。限制色相偏转，保留颊红。
    delta = np.percentile(source[sample], 64, axis=0) - np.percentile(result[sample], 64, axis=0)
    exposure = np.dot(delta, [.25, .6, .15])
    offset = np.clip(exposure * .55, -12, 14) + np.clip((delta - exposure) * .37, -4, 4)
    weight = fade(47, 118, result[..., 1]) * fade(254, 223, result[..., 0])
    weight *= fade(3, 24, result[..., 0] - result[..., 2])
    return np.clip(np.rint(result + weight[..., None] * offset), 0, 255).astype(np.uint8)


def portrait_prompt(data):
    yaw = data["yaw"]
    angle = min(yaw, 360 - yaw)
    side = "right" if yaw < 180 else "left"
    view = ("front view, looking at camera" if angle < 18 else
            ("three quarter view" if angle < 68 else "side profile") + " facing " + side)
    eyes = "brown eyes with soft catchlights" if angle < 68 else "visible eye in profile"
    return (f"Photographic headshot of an {PRESETS[data['model']].description}, {view}, "
            f"relaxed expression, gently closed lips, {eyes}, natural brows, "
            "lifelike skin texture, soft studio light, warm grey background, sharp focus, 85mm lens")


class FaceRestorer:
    """只处理预设人物近正面的同机位局部参考，权重缺失或不可用时继续原推理。"""

    def __init__(self, path):
        self.model = None
        if path.is_file():
            try:
                self.model = ov.Core().compile_model(
                    str(path), "CPU", {"INFERENCE_NUM_THREADS": 6, "NUM_STREAMS": "1"})
            except (RuntimeError, ValueError, OSError) as error:
                print(f"跳过面部修复模型，加载失败 {error}", flush=True)

    def __call__(self, pixels, data):
        yaw = data["yaw"]
        tilt = data.get("tilt", .035)
        amount = .68 * fade(30, 10, min(yaw, 360 - yaw)) * fade(.22, .09, abs(tilt))
        if self.model is None or amount <= 0 or data.get("personal"):
            return pixels
        # 当前网格双眼间距约为身高的 3.66%，对齐到 GFPGAN 的 512 像素人脸坐标系。
        scale = SIZE / SPAN
        ratio = .0366 * scale / 127
        cx = SIZE * .485 + .043 * scale * math.sin(math.radians(yaw))
        cy = SIZE * .518 + .045 * scale * (tilt - .035)
        left, top = cx - ratio * 256, cy - ratio * 240
        crop = Image.fromarray(pixels).transform(
            (512, 512), Image.Transform.AFFINE, (ratio, 0, left, 0, ratio, top),
            Image.Resampling.BICUBIC, fillcolor=GROUND)
        raw = np.asarray(crop, dtype=np.float32) / 127.5 - 1
        try:
            output = self.model([np.ascontiguousarray(raw.transpose(2, 0, 1)[None])])[0]
            rgb = ((output[0].transpose(1, 2, 0) + 1) * 127.5).clip(0, 255).astype(np.uint8)
        except (RuntimeError, ValueError, IndexError) as error:
            self.model = None
            print(f"跳过面部修复模型，推理失败 {error}", flush=True)
            return pixels
        y, x = np.ogrid[:SIZE, :SIZE]
        radius = np.hypot((x - cx) / (.042 * scale), (y - cy - .011 * scale) / (.049 * scale))
        weight = amount * fade(1.18, .80, radius)
        restored = Image.fromarray(rgb).transform(
            (SIZE, SIZE), Image.Transform.AFFINE,
            (1/ratio, 0, -left/ratio, 0, 1/ratio, -top/ratio), Image.Resampling.BICUBIC)
        return np.rint(pixels + weight[..., None] * (np.asarray(restored, np.float32) - pixels)).astype(np.uint8)


def recover_detail(frame, ref, data):
    """按实时投影恢复 VAE 压缩损失的五官细节，保留整图光照和衣领。"""
    full = data["framing"] == "full"
    if full:
        frame = frame.resize((frame.width * 2, frame.height * 2), Image.Resampling.LANCZOS)
    yaw = data["yaw"]
    angle = min(yaw, 360 - yaw)
    if angle >= 106:
        return frame
    cx, cy, scale = projection(data, *frame.size)
    left, top = max(0, int(cx - .10 * scale)), max(0, int(cy - .09 * scale))
    right, bottom = min(frame.width, math.ceil(cx + .10 * scale)), min(frame.height, math.ceil(cy + .08 * scale))
    region = frame.crop((left, top, right, bottom))
    extent = tuple(SIZE * (.5 + (i - center) / (scale * SPAN))
                   for i, center in ((left, cx), (top, cy), (right, cx), (bottom, cy)))
    detail = ref.transform(region.size, Image.Transform.EXTENT, extent, Image.Resampling.BICUBIC)
    y, x = np.ogrid[top:bottom, left:right]
    dx = (x + .5 - cx) / scale - .043 * math.sin(math.radians(yaw)) + .003
    dy = (y + .5 - cy) / scale
    distance = np.hypot(dx / .045, (dy - .011 - .045 * (data.get("tilt", .035) - .035)) / .057)
    weight = fade(1.33, .77, distance) * fade(.069, .051, dy)
    weight *= fade(106, 55, angle) * (.98 if full else .87)
    if data.get("personal"):
        # 本人模式仅取当前三维渲染的细节，降低网格边缘和纹理噪声。
        weight *= .68

    def smooth(image, radius):
        return np.asarray(image.filter(ImageFilter.GaussianBlur(scale * radius)), np.float32)

    base = np.asarray(region, np.float32)
    high = np.asarray(detail, np.float32)
    # 保留整图的低频明暗变化，补偿缩放时丢失的睫毛、眼睑和唇线。
    high = high + .19 * (high - smooth(detail, .0016))
    high += .52 * (smooth(region, .013) - smooth(detail, .013))
    result = base + weight[..., None] * (high - base)
    frame.paste(Image.fromarray(np.clip(np.rint(result), 0, 255).astype(np.uint8)), (left, top))
    return frame


@dataclass
class HeadConstraint:
    top: int
    left: int
    values: np.ndarray
    mask: np.ndarray
    reference: Image.Image

    def apply(self, tensor):
        h, w = self.mask.shape
        region = tensor.data[:, :, self.top:self.top+h, self.left:self.left+w]
        region += self.mask * (self.values - region)


class PortraitGuide:
    def __init__(self, model_path):
        self.encoder = ov.Core().compile_model(
            str(model_path / "vae_encoder" / "openvino_model.xml"), "CPU",
            {"INFERENCE_NUM_THREADS": 6, "NUM_STREAMS": "1"})
        self.restorer = FaceRestorer(model_path.parent / "gfpgan_1.4.onnx")
        self.views = OrderedDict()

    def portrait(self, pipe, image, data, cancelled):
        # 本人模式从实时三维头部直接编码，避免预设人物和另一张照片的参考串用。
        if data.get("personal"):
            return Image.fromarray(head_input(image, data))
        key = reference_key(data)
        if key in self.views:
            self.views.move_to_end(key)
            return self.views[key]
        identity = PRESETS[data["model"]]
        yaw = data["yaw"]
        angle = min(yaw, 360 - yaw)
        pixels = head_input(image, data)
        # 背面不使用人脸提示，保留三维模型本身的发型与朝向。
        if angle < 111:
            prompt = portrait_prompt(data)
            out = pipe.generate(
                prompt, ov.Tensor(pixels[None].copy()), width=SIZE, height=SIZE,
                strength=.28 if angle < 68 else .21, num_inference_steps=2,
                guidance_scale=8., rng_seed=identity.seed, callback=lambda *_: cancelled())
            if cancelled():
                return None
            pixels = match_head_light(pixels, self.restorer(out.data[0], data))
            if cancelled():
                return None
        # 仅在本机内存缓存同一人物的视角参考，单独限制数量，不缓存输入图。
        result = Image.fromarray(pixels)
        self.views[key] = result
        if len(self.views) > 12:
            self.views.popitem(last=False)
        return result

    def constraint(self, pipe, image, data, size, cancelled):
        ref = self.portrait(pipe, image, data, cancelled)
        if ref is None or cancelled():
            return None
        width, height = size
        cx, cy, scale = projection(data, width, height)
        left = max(0, math.floor((cx - .102 * scale) / 8))
        right = min(width // 8, math.ceil((cx + .102 * scale) / 8))
        top = max(0, math.floor((cy - .109 * scale) / 8))
        bottom = min(height // 8, math.ceil((cy + .101 * scale) / 8))
        # 在采样网格对齐的小窗口编码，避免裁剪取整使五官在全身和近景之间漂移。
        box = tuple(SIZE * (.5 + (i * 8 - center) / (scale * SPAN))
                    for i, center in ((left, cx), (top, cy), (right, cx), (bottom, cy)))
        area = ref.transform(((right-left)*8, (bottom-top)*8), Image.Transform.EXTENT, box,
                             Image.Resampling.BICUBIC, fillcolor=GROUND)
        raw = np.asarray(area, dtype=np.float32).transpose(2, 0, 1)[None]
        values = self.encoder([np.ascontiguousarray(raw / 127.5 - 1)])[0][:, :4] * .18215
        y, x = np.ogrid[top:bottom, left:right]
        dx, dy = (x * 8 + 4 - cx) / scale, (y * 8 + 4 - cy) / scale
        radius = .063 + .009 * abs(math.sin(math.radians(data["yaw"])))
        distance = np.sqrt((dx / radius) ** 2 + ((dy + .006) / .080) ** 2)
        # 在下颌与两鬓渐变退出，衣领、肩线、体型和背景仍由本次完整引导图决定。
        mask = .97 * fade(1.19, .76, distance) * fade(.077, .040, dy)
        return HeadConstraint(top, left, values, mask.astype(np.float32), ref)
