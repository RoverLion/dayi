"""可选的单图 CUDA 推理。复用本地 IR 权重、分词器和 OpenVINO 随机数序列。"""

from functools import wraps

import numpy as np
import openvino as ov
import openvino_genai as genai
import torch

if __package__:
    from .cuda_ir import CudaGraph
    from .inference import CudaFailure, LowVideoMemory, available_memory_mib, checkpoint
    from .lcm_sampler import sample
else:
    from cuda_ir import CudaGraph
    from inference import CudaFailure, LowVideoMemory, available_memory_mib, checkpoint
    from lcm_sampler import sample


def _tensor(array):
    x = torch.as_tensor(array, device="cuda", dtype=torch.float16)
    return x.contiguous(memory_format=torch.channels_last) if x.ndim == 4 else x


def _array(tensor):
    array = tensor.float().cpu().numpy()
    if not np.isfinite(array).all():
        raise FloatingPointError("CUDA 半精度推理溢出")
    return array


def _inference(fn):
    @wraps(fn)
    @torch.inference_mode()
    def run(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except CudaFailure:
            raise
        except (RuntimeError, FloatingPointError, ValueError, TypeError) as error:
            raise CudaFailure() from error
    return run


class CudaLcm:
    @torch.inference_mode()
    def __init__(self, model_path, automatic=True):
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA 不可用")
        self.automatic = automatic
        free = available_memory_mib(torch.cuda)
        if automatic and free < 2560:
            raise LowVideoMemory()
        self.text = genai.CLIPTextModel(str(model_path / "text_encoder"), "CPU",
                                        INFERENCE_NUM_THREADS=4, NUM_STREAMS=1)
        self.compact = free < 4096
        self.unet = CudaGraph(model_path / "unet", compact=self.compact)
        self.encoder = CudaGraph(model_path / "vae_encoder")
        self.decoder = CudaGraph(model_path / "vae_decoder")
        torch.cuda.empty_cache()
        print("CUDA 可用显存", free, "MiB，模型占用",
              torch.cuda.memory_allocated() // 1024**2, "MiB，按层反量化", self.compact, flush=True)

    @_inference
    def has_capacity(self):
        if not self.automatic:
            return True
        # 常驻权重已分配。分配器可复用的内存也可供本次激活值使用。
        reusable = (torch.cuda.memory_reserved() - torch.cuda.memory_allocated()) // 1024**2
        return available_memory_mib(torch.cuda) + reusable >= 1280

    @_inference
    def encode(self, inputs):
        return [_array(self.encoder(_tensor(inputs[0])))]

    @_inference
    def generate(self, prompt, source, *, width, height, strength, num_inference_steps,
                 guidance_scale, rng_seed, callback):
        pixels = source.data
        if pixels.shape != (1, height, width, 3):
            raise ValueError("本机 CUDA 只处理已缩放的单张 RGB 图")
        rgb = pixels.transpose(0, 3, 1, 2).astype(np.float32) / 127.5 - 1
        checkpoint()
        # 普通模式在阶段间检查，显存紧张时在编解码和单步采样内部也允许取消。
        interval = 16 if self.compact else 0
        moments = _array(self.encoder(_tensor(rgb), checkpoint_interval=interval))
        checkpoint()
        text = _tensor(self.text.infer(prompt, "", False).data)

        def predict(latent, timestep, embedding):
            t = torch.tensor([timestep], device="cuda", dtype=torch.int64)
            return _array(self.unet(_tensor(latent), t, text, _tensor(embedding),
                                    checkpoint_interval=512 if self.compact else 0))

        latent = sample(moments, num_inference_steps, strength, guidance_scale,
                        rng_seed, predict, callback)
        if latent is None:
            return None
        result = _array(self.decoder(_tensor(latent), checkpoint_interval=interval)).transpose(0, 2, 3, 1)
        if self.compact:
            torch.cuda.empty_cache()
        image = np.clip(np.rint((result + 1) * 127.5), 0, 255).astype(np.uint8)
        return ov.Tensor(np.ascontiguousarray(image))
