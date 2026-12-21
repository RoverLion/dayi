"""本机 DreamShaper v7 的 LCM 图生图采样，UNet 由调用方提供。

对照 OpenVINO GenAI 2026.5.1.0 的 schedulers/lcm.cpp、models/autoencoder_kl.cpp
和 stable_diffusion_pipeline.hpp，固定使用项目随权重校验的调度配置。
https://github.com/openvinotoolkit/openvino.genai/tree/bda821b6f4f/src/cpp/src/image_generation
"""

import math

import numpy as np
import openvino as ov
import openvino_genai as genai


_SCALE = np.float32(.18215)


def _schedule():
    # 与 C++ linspace<float, float> 一致，步长先舍入到 float32，末项取精确端点。
    lo, hi = np.sqrt(np.array([.00085, .012], dtype=np.float32))
    roots = lo + np.arange(1000, dtype=np.float32) * ((hi - lo) / np.float32(999))
    roots[-1] = hi
    products = np.cumprod(1 - roots * roots, dtype=np.float32)
    return np.sqrt(products), np.sqrt(1 - products)


_SIGNAL, _NOISE = _schedule()


def _timesteps(steps, strength):
    # strength 控制原始 50 个时间点中的可用范围，实际 UNet 次数仍为 steps。
    if not 0 < strength <= 1:
        raise ValueError("重绘强度应在 (0, 1] 内")
    count = int(np.float32(50) * np.float32(strength))
    if not 1 <= steps <= count:
        raise ValueError("重绘强度不足以支持当前采样步数")
    stride = np.float32(count) / np.float32(steps)
    return [20 * (count - int(np.float32(i) * stride)) - 1 for i in range(steps)]


def _embedding(guidance):
    # LCM 使用 256 维 timestep_cond，只对正向文本推理一次。
    delta = np.float32(math.log(10000) / 127)
    decay = -np.arange(128, dtype=np.float32) * delta
    frequencies = np.exp(decay.astype(np.float64)).astype(np.float32)
    phase = frequencies * ((np.float32(guidance) - 1) * 1000)
    return np.concatenate((np.sin(phase), np.cos(phase)))[None]


def sample(moments, steps, strength, guidance, seed, predict, callback):
    """接收单张 VAE 编码参数，返回可直接解码的 NCHW float32，取消时返回 None。"""
    moments = np.asarray(moments, dtype=np.float32)
    if moments.ndim != 4 or moments.shape[:2] != (1, 8) or not moments.size:
        raise ValueError("VAE 编码应为 [1, 8, H, W]")
    times = _timesteps(steps, strength)
    embedding = _embedding(guidance)
    generator = genai.CppStdGenerator(seed)
    mean, logvar = np.split(moments, 2, axis=1)
    shape = ov.Shape(mean.shape)

    def noise():
        return generator.randn_tensor(shape).data

    def add_noise(clean, t):
        return _SIGNAL[t] * clean + _NOISE[t] * noise()

    # 同一随机流依次供 VAE 后验、初始噪声及每个非末步使用。
    std = np.exp(.5 * np.clip(logvar, -30, 20).astype(np.float64)).astype(np.float32)
    latent = add_noise((mean + std * noise()) * _SCALE, times[0])
    for i, t in enumerate(times):
        epsilon = np.asarray(predict(latent, t, embedding), dtype=np.float32)
        if epsilon.shape != mean.shape:
            raise ValueError("UNet 输出尺寸与潜变量不匹配")
        original = (latent - _NOISE[t] * epsilon) / _SIGNAL[t]
        scaled = t * 10
        denominator = scaled * scaled + .25
        skip = np.float32(.25 / denominator)
        out = np.float32(scaled / math.sqrt(denominator))
        denoised = out * original + skip * latent
        # 回调看到干净的预测图。中间步的展示修改不能改变下一步，末步的人像约束要传给解码器。
        if i + 1 < steps:
            latent = add_noise(denoised, times[i + 1])
        if callback is not None and callback(i, steps, ov.Tensor(denoised, shared_memory=True)):
            return None
    return denoised / _SCALE
