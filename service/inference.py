"""可选 CUDA 环境的加载和释放。CPU 环境无需安装或导入 torch。"""

import gc
from contextvars import ContextVar
import os
from pathlib import Path
import subprocess
import sys


class CudaFailure(RuntimeError):
    """只有加速推理失败时才切换设备。"""


class RenderCancelled(Exception):
    """当前画面已失效，终止这次计算，不触发 CPU 重试。"""


# 只在当前推理请求内可见，不把连接或照片绑定在常驻的模型实例上。
cancel_check = ContextVar("dayi_cancel_check", default=None)


def checkpoint():
    cancelled = cancel_check.get()
    if cancelled is not None and cancelled():
        raise RenderCancelled()


class LowVideoMemory(Exception):
    """当前物理显存不足，稍后允许重新检查。"""


def windows_free_mib(device="0"):
    # Windows 的 WDDM 可能给出进程预算，而不是整卡空闲显存。按 UUID 核对物理卡。
    if sys.platform == "win32":
        smi = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "nvidia-smi.exe"
        try:
            result = subprocess.run(
                [str(smi), f"--id={device}", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                capture_output=True, timeout=3, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
            return int(result.stdout.strip())
        except (OSError, subprocess.SubprocessError, AttributeError, ValueError):
            pass


def available_memory_mib(cuda):
    free = cuda.mem_get_info()[0] // 1024**2
    props = cuda.get_device_properties(cuda.current_device())
    physical = windows_free_mib(f"GPU-{props.uuid}") if hasattr(props, "uuid") else None
    return free if physical is None else min(free, physical)


def cuda_pipeline(model_path):
    packages = Path(__file__).resolve().parents[1] / ".local-ai" / "cuda-packages"
    device = os.environ.get("DAYI_DEVICE", "AUTO").strip().upper()
    if device not in ("AUTO", "CPU", "CUDA"):
        print("DAYI_DEVICE 仅支持 AUTO、CPU、CUDA，使用 CPU", flush=True)
        return None
    if device == "CPU" or (device == "AUTO" and not (packages / "torch").is_dir()):
        return None
    # 留出模型、CUDA 上下文和全尺寸中间张量的空间。在加载 torch 前先查物理卡。
    if device == "AUTO" and not os.environ.get("CUDA_VISIBLE_DEVICES"):
        free = windows_free_mib()
        if free is not None and free < 3072:
            raise LowVideoMemory()
    if packages.is_dir() and str(packages) not in sys.path:
        sys.path.insert(0, str(packages))
    if __package__:
        from .cuda_lcm import CudaLcm
    else:
        from cuda_lcm import CudaLcm
    return CudaLcm(model_path, automatic=device == "AUTO")


def release_cuda():
    # 在原异常栈和模型的引用都解除后调用。正常出图保留分配器缓存。
    torch = sys.modules.get("torch")
    if torch is not None:
        try:
            gc.collect()
            if torch.cuda.is_initialized():
                torch.cuda.empty_cache()
        except (RuntimeError, AttributeError, OSError) as error:
            print("无法释放 CUDA 缓存", type(error).__name__, flush=True)
