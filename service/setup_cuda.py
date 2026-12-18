"""在项目的独立目录安装可选的 Windows CUDA 运行库，已有安装可离线复用。"""

import importlib.util
from pathlib import Path
import subprocess
import sys
from urllib.parse import unquote, urlsplit


def main():
    root = Path(__file__).resolve().parents[1] / ".local-ai"
    dest = root / "cuda-packages"
    cache = root / "torch-wheel"
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12) or sys.prefix == sys.base_prefix:
        raise SystemExit("请先在 Windows 上运行 npm run local:setup")
    spec = Path(__file__).with_name("requirements-cuda.txt").read_text(encoding="utf-8")
    url = urlsplit(spec.split("torch @ ", 1)[1].strip())
    wheel = cache / unquote(Path(url.path).name)
    version = wheel.name.split("-")[1]
    if not (dest / f"torch-{version}.dist-info").is_dir() or not (dest / "torch").is_dir():
        if importlib.util.find_spec("pip") is None:
            subprocess.run([sys.executable, "-m", "ensurepip"], check=True)
        cmd = [sys.executable, "-m", "pip", "install", "--target", str(dest),
               "--only-binary=:all:", "--upgrade", "--disable-pip-version-check"]
        if wheel.is_file():
            # 本地缓存也由 pip 按同一 SHA-256 校验。依赖和主包一起从缓存安装。
            cmd.extend(["--no-index", "--find-links", str(cache), wheel.as_uri() + "#" + url.fragment])
        else:
            cmd.extend(["-r", str(Path(__file__).with_name("requirements-cuda.txt"))])
        subprocess.run(cmd, check=True)
    sys.path.insert(0, str(dest))
    import torch
    if not torch.cuda.is_available():
        raise SystemExit("CUDA 未就绪，启动后会回退到 CPU。请检查 NVIDIA 显卡和驱动。")
    print(f"PyTorch {torch.__version__} · CUDA {torch.version.cuda} · {torch.cuda.get_device_name()}")


if __name__ == "__main__":
    main()
