"""在本机根据当前三维试穿视角生成棚拍参考图。"""

import argparse
import base64
from collections import OrderedDict
import hashlib
import re
import io
import json
import os
import secrets
import select
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ["OPENVINO_TELEMETRY_OPTOUT"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"

import numpy as np
import openvino as ov
import openvino_genai as genai
from PIL import Image, ImageFilter

if __package__:
    from .identity import PortraitGuide, recover_detail
else:
    from identity import PortraitGuide, recover_detail

ROOT = Path(__file__).resolve().parents[1]
MODEL = "LCM_Dreamshaper_v7-int8-ov"
PREFIX = "data:image/png;base64,"
PORT = 4181
JOB = re.compile(r"[0-9a-f]{32}")
CACHE_TTL = 3600
CACHE_LIMIT = 24


# 先按真实渲染帧验证画质。全身低分辨率容易丢失小面积的面部与内搭细节。
def has_square_dress(data):
    return any(item.get("slot") == "连衣裙" and item.get("asset") == 15 for item in data.get("items", ()))


def settings(data):
    # 横纹和用户自己的上衣优先保留三维引导图中的轮廓与图案。颜色或题材不能作为借用样衣的依据。
    preserve_top = any(item.get("slot") == "上衣" and item.get("asset") in (3, None)
                       for item in data.get("items", ()))
    if has_square_dress(data) or preserve_top:
        if data["strength"] == "fast":
            return (384, 576, 2, 0.215) if data["framing"] == "upper" else (448, 672, 2, 0.22)
        return 512, 768, 5, 0.20 if data["strength"] == "faithful" else 0.26
    if data["strength"] == "fast":
        return (384, 576, 2, 0.32) if data["framing"] == "upper" else (448, 672, 2, 0.33)
    return 512, 768, 5, 0.30 if data["strength"] == "faithful" else 0.42


ITEMS = (
    "ivory chunky cable knit V neck cardigan with four brown buttons over white crewneck tee",
    "light blue oxford shirt", "burgundy crew neck wool sweater", "fine navy horizontal stripes on white cotton T-shirt, navy crew neck binding, short set-in sleeves, straight narrow stripes, natural cotton drape",
    "charcoal straight trousers", "light blue jeans", "brown pleated skirt", "khaki trousers",
    "black leather penny loafers", "white lace-up runners with grey suede toes and dark rubber outsoles",
    "small burgundy trapezoid handbag with a single arched handle and curved flap", "brown leather tote with twin handles",
    "beige belted trench coat", "navy blazer", "black fitted dress", "sage green cotton sundress, straight square neckline, short puff sleeves with gathered cuffs, vertically gathered bodice, elastic shirred waist, continuous front panel, tiered ankle length flounced skirt",
)
SLOTS = {"上衣": "top", "外套": "coat", "下装": "bottoms", "鞋履": "shoes", "包袋": "bag", "连衣裙": "dress"}
COLORS = {"白": "white", "黑": "black", "蓝": "blue", "红": "red", "绿": "green", "棕": "brown",
          "紫": "purple", "灰": "gray", "黄": "yellow", "粉": "pink", "卡其": "khaki", "米": "ivory"}
MATERIALS = {"棉": "cotton", "毛": "wool", "皮": "leather", "麻": "linen", "牛仔": "denim", "丝": "silk"}


def describe(item):
    index = item.get("asset")
    if type(index) is int and 0 <= index < len(ITEMS):
        return ITEMS[index]
    # 私人单品只映射已知属性，不将自由文本用作提示词。
    color = next((v for k, v in COLORS.items() if k in item.get("color", "")), "")
    material = next((v for k, v in MATERIALS.items() if k in item.get("fabric", "")), "")
    return " ".join(filter(bool, (color, material, SLOTS[item["slot"]])))


def prompt_for(data):
    yaw = data["yaw"]
    side = "right" if yaw < 180 else "left"
    angle = min(yaw, 360 - yaw)
    if angle < 18:
        view = "front view"
    elif angle < 68:
        view = "three quarter view facing " + side
    elif angle < 111:
        view = "side profile facing " + side
    elif angle < 158:
        view = "rear three quarter view facing " + side
    else:
        view = "back view, facing away from camera"
    upper = data["framing"] == "upper"
    frame = "waist up" if upper else "full length"
    adult = "woman" if data["model"] == "女模" else "man"
    items = [describe(x) for x in data["items"] if not upper or x["slot"] != "鞋履"]
    slots = {item["slot"] for item in data["items"]}
    if "连衣裙" not in slots:
        if "上衣" not in slots:
            items.append("plain crew neck T-shirt")
        if not upper and "下装" not in slots:
            items.append("casual shorts")
    person = f"adult {adult}" if data.get("personal") else f"adult Japanese {adult}"
    return (f"Professional {frame} studio photo, {view} of an {person}, dark hair, "
            f"wearing {', '.join(items)}, realistic skin texture, sharp detailed fabric, "
            "soft light, plain warm grey background, fashion catalogue, 85mm lens")


# studio.ts 在引导帧的透明度通道标注通过深度测试的鞋包，不传单品原图或屏幕坐标。
ACCESSORIES = {"包袋": 249, "鞋履": 252}


def recover_accessories(frame, guide, alpha, items):
    """按当前机位的可见区域，恢复包口、提手、鞋带和鞋底结构。"""
    if alpha is None:
        return frame
    w, h = guide.size
    ratio = frame.width / w
    for slot in sorted({item["slot"] for item in items} & ACCESSORIES.keys()):
        tag = ACCESSORIES[slot]
        mask = alpha.point([255 if code == tag else 0 for code in range(256)])
        extent = mask.getbbox()
        if not extent:
            continue
        x0, y0, x1, y1 = extent
        box = (max(0, x0 - 12), max(0, y0 - 12), min(w, x1 + 12), min(h, y1 + 12))
        dest = tuple(round(a * ratio) for a in box)
        region = frame.crop(dest)
        source = guide.crop(box).resize(region.size, Image.Resampling.LANCZOS)
        coverage = mask.crop(box).resize(region.size, Image.Resampling.BILINEAR)
        coverage = coverage.filter(ImageFilter.GaussianBlur(.62 * ratio))
        # 仅匹配周围柔光，限制整图生成的异色侵入。衣裤和手指遮挡处保留本次成片。
        blur = ImageFilter.GaussianBlur(4.5 * ratio)
        delta = np.asarray(region.filter(blur), np.float32) - np.asarray(source.filter(blur), np.float32)
        base = np.asarray(region, np.float32)
        edge = source.filter(ImageFilter.GaussianBlur(.44 * ratio))
        detail = np.asarray(edge, np.float32) + np.clip(delta, -20, 20) * .42
        weight = np.asarray(coverage, np.float32)[..., None] * (.94 / 255)
        pixels = base + (detail - base) * weight
        frame.paste(Image.fromarray(np.rint(pixels).clip(0, 255).astype(np.uint8)), dest)
    return frame


def decode_input(data):
    required = {"guide", "yaw", "framing", "model", "items", "strength"}
    if not isinstance(data, dict) or set(data) - {"tilt", "regenerate", "personal"} != required:
        raise ValueError()
    if type(data.get("personal", False)) is not bool:
        raise ValueError()
    if type(data.get("regenerate", False)) is not bool:
        raise ValueError()
    tilt = data.get("tilt", .035)
    if type(tilt) not in (int, float) or not -.36 <= tilt <= .36:
        raise ValueError()
    if (type(data["yaw"]) is not int or not 0 <= data["yaw"] < 360
            or data["framing"] not in ("upper", "full") or data["model"] not in ("男模", "女模")
            or data["strength"] not in ("fast", "natural", "faithful") or not isinstance(data["items"], list)
            or not 1 <= len(data["items"]) <= 5):
        raise ValueError()
    for item in data["items"]:
        if (not isinstance(item, dict) or item.get("slot") not in SLOTS
                or set(item) - {"slot", "asset", "fabric", "color"}
                or ("asset" in item and (type(item["asset"]) is not int or not 0 <= item["asset"] < len(ITEMS)))
                or any(not isinstance(item.get(k, ""), str) or len(item.get(k, "")) > 64
                       for k in ("fabric", "color"))):
            raise ValueError()
    uri = data["guide"]
    if not isinstance(uri, str) or not uri.startswith(PREFIX):
        raise ValueError()
    payload = base64.b64decode(uri[len(PREFIX):], validate=True)
    with Image.open(io.BytesIO(payload), formats=["PNG"]) as img:
        if img.size != (640, 960) or img.mode not in ("RGB", "RGBA") or img.is_animated:
            raise ValueError()
        if (img.mode == "RGBA" and any(item["slot"] in ACCESSORIES for item in data["items"])
                and img.getchannel("A").getextrema()[0] < 255):
            return img.copy()
        return img.convert("RGB")


def cache_key(data, image):
    # 使用解码后的完整画面，包括体型、衣物纹理和角度。忽略 PNG 压缩及选衣先后顺序。
    params = {k: data[k] for k in ("yaw", "model", "framing", "strength")}
    params["tilt"] = float(data.get("tilt", .035)) or 0.
    params["items"] = sorted(data["items"], key=lambda item: json.dumps(item, sort_keys=True))
    digest = hashlib.sha256(image.tobytes())
    digest.update(json.dumps(params, sort_keys=True).encode())
    return digest.digest()


class Busy(Exception):
    pass


class Studio:
    def __init__(self):
        self.lock = threading.Lock()
        self.status = "starting"
        self.pipe = None
        self.identity = None
        self.active = None
        self.recent = OrderedDict()
        self.busy = False
        self.generation = 0

    def progress(self, job):
        # 单任务串行推理，原子替换快照，查询不等待推理锁。
        snapshot = self.active
        if snapshot and snapshot[0] == job:
            return snapshot[1]
        return dict(stage="waiting", step=0, total=0)

    # 读写成图缓存时由调用方持有短锁。长耗时的推理期间仍允许读取已完成的成图。
    def _lookup(self, key):
        entry = self.recent.get(key)
        if entry and time.monotonic() - entry[0] < CACHE_TTL:
            self.recent.move_to_end(key)
            return entry[1]
        self.recent.pop(key, None)

    def _remember(self, key, result):
        self.recent[key] = (time.monotonic(), result)
        self.recent.move_to_end(key)
        while len(self.recent) > CACHE_LIMIT:
            self.recent.popitem(last=False)

    def clear(self):
        with self.lock:
            self.generation += 1
            self.recent.clear()
            # 人物参考仅由单个推理线程访问。正在计算时等本步结束后清理，防止旧结果回填。
            if not self.busy and self.identity is not None:
                self.identity.views.clear()

    def refine(self, data, image, cancelled, job, generation):
        # 本人脸模只在页面内复用。服务端不保留含个人形象的成图或参考。
        key = None if data.get("personal") else cache_key(data, image)
        with self.lock:
            if generation != self.generation:
                return None
            if key is not None and not data.get("regenerate"):
                cached = self._lookup(key)
                if cached:
                    return dict(image=cached, seconds=0, cached=True)
            if self.busy:
                raise Busy()
            self.busy = True

        def obsolete():
            return generation != self.generation or cancelled()

        try:
            if obsolete():
                return None
            started = time.monotonic()
            result = self.render(data, image, obsolete, job)
            if not result or obsolete():
                return None
            with self.lock:
                if generation != self.generation:
                    return None
                # 手动重生只在完整出图后替换原记录，失败或取消均保留上次成片。
                if key is not None:
                    self._remember(key, result)
            return dict(image=result, seconds=round(time.monotonic() - started, 1), cached=False)
        finally:
            with self.lock:
                self.active = None
                self.busy = False
                if generation != self.generation and self.identity is not None:
                    self.identity.views.clear()

    def prepare(self, model_path):
        try:
            self.pipe = genai.Image2ImagePipeline(
                str(model_path), "CPU", INFERENCE_NUM_THREADS=8, NUM_STREAMS=1
            )
            self.identity = PortraitGuide(model_path)
            self.status = "ready"
            print(f"{MODEL} CPU ready", flush=True)
        except Exception:
            self.status = "failed"
            traceback.print_exc()

    def render(self, data, image, cancelled, job=None):
        width, height, steps, strength = settings(data)

        def publish(stage, count, total):
            self.active = (job, dict(stage=stage, step=count, total=total))

        alpha = image.getchannel("A") if image.mode == "RGBA" else None
        if alpha is not None:
            image = image.convert("RGB")
        anchor = None
        if self.identity is not None:
            publish("identity", 0, steps)
            anchor = self.identity.constraint(self.pipe, image, data, (width, height), cancelled)
            if anchor is None or cancelled():
                return None

        def sample(index, total, latent):
            # OpenVINO 的回调在每次去噪完成后触发，步号从零起算。
            done = int(index) + 1
            if done == total and anchor is not None:
                anchor.apply(latent)
            publish("decoding" if done == total else "denoising", done, int(total))
            return cancelled()

        publish("encoding", 0, steps)
        rgb = image.resize((width, height), Image.Resampling.LANCZOS)
        source = ov.Tensor(np.asarray(rgb, dtype=np.uint8)[None].copy())
        # 首次试穿沿用固定种子。重生只改变整图采样，头部约束始终复用原人物。
        seed = 43 + secrets.randbelow(2**31 - 43) if data.get("regenerate") else 42
        out = self.pipe.generate(
            prompt_for(data), source, width=width, height=height,
            strength=strength, num_inference_steps=steps, guidance_scale=8.0, rng_seed=seed,
            callback=sample,
        )
        if cancelled():
            return None
        publish("finishing", steps, steps)
        dest = io.BytesIO()
        frame = Image.fromarray(out.data[0])
        if anchor is not None:
            frame = recover_detail(frame, anchor.reference, data)
        frame = recover_accessories(frame, image, alpha, data["items"])
        if cancelled():
            return None
        frame.save(dest, "PNG", compress_level=2)
        return PREFIX + base64.b64encode(dest.getvalue()).decode("ascii")


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def log_message(self, *_):
        pass

    def reply(self, code, data):
        body = json.dumps(data).encode()
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except OSError:
            pass

    def local(self):
        return self.headers.get("Host") == f"127.0.0.1:{PORT}" and not self.headers.get("Origin")

    def do_GET(self):
        match = re.fullmatch(r"/progress\?id=([0-9a-f]{32})", self.path)
        if self.local() and match and self.headers.get("X-Dayi-Local") == "1":
            return self.reply(200, self.server.studio.progress(match[1]))
        if not self.local() or self.path != "/health":
            return self.reply(404, {})
        self.reply(200, {"status": self.server.studio.status, "model": MODEL, "device": "CPU",
                                 "portrait": "GFPGAN v1.4" if self.server.studio.identity is not None
                                 and self.server.studio.identity.restorer.model is not None else None})

    def cancelled(self):
        # 代理只发一次请求，读完请求体后有可读信号表示连接已关闭或请求异常。
        return bool(select.select([self.connection], [], [], 0)[0])

    def do_POST(self):
        if (not self.local() or self.path not in ("/refine", "/cache/clear")
                or self.headers.get("X-Dayi-Local") != "1"
                or self.headers.get_content_type() != "application/json" or "Transfer-Encoding" in self.headers):
            return self.reply(403, {})
        job = self.headers.get("X-Dayi-Job")
        if job is not None and not JOB.fullmatch(job):
            return self.reply(400, {"error": "invalid"})
        studio = self.server.studio
        if studio.status != "ready":
            return self.reply(503, {"error": "unavailable"})
        generation = studio.generation
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= (128 if self.path == "/cache/clear" else 3_600_000):
                return self.reply(413, {"error": "invalid"})
            raw = self.rfile.read(size)
            if len(raw) != size:
                return self.reply(400, {"error": "invalid"})
            data = json.loads(raw)
            if self.path == "/cache/clear":
                if data != {}:
                    return self.reply(400, {"error": "invalid"})
                studio.clear()
                return self.reply(200, {"cleared": True})
            image = decode_input(data)
        except (ValueError, TypeError, RecursionError, OSError, Image.DecompressionBombError):
            return self.reply(400, {"error": "invalid"})
        try:
            result = studio.refine(data, image, self.cancelled, job, generation)
            if result:
                self.reply(200, result)
            elif not self.cancelled():
                self.reply(409, {"error": "cancelled"})
        except Busy:
            self.reply(429, {"error": "busy"})
        except Exception as error:
            print("推理失败", type(error).__name__, flush=True)
            self.reply(500, {"error": "failed"})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, default=ROOT / ".local-ai" / "dreamshaper")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.studio = Studio()
        threading.Thread(target=server.studio.prepare, args=(args.model_dir,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
