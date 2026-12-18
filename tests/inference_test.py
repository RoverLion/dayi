"""验证设备选择、异常回退和任务取消。无需显卡、torch 或模型权重。"""

from http.client import HTTPMessage
from io import BytesIO
import os
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

from service.inference import (CudaFailure, LowVideoMemory, available_memory_mib,
                               cancel_check, checkpoint, cuda_pipeline)
from service.local_ai import MODEL, Busy, Handler, Studio


class InferenceTest(unittest.TestCase):
    def setUp(self):
        self.studio = Studio()
        self.path = Path("dreamshaper")
        self.pipe = Mock()
        self.cpu = self.enterContext(patch("service.local_ai.genai.Image2ImagePipeline"))
        self.portrait = self.enterContext(patch("service.local_ai.PortraitGuide"))
        self.gpu = self.enterContext(patch("service.local_ai.cuda_pipeline", return_value=self.pipe))
        self.release = self.enterContext(patch("service.local_ai.release_cuda"))
        self.enterContext(patch("service.local_ai.traceback.print_exc"))

    def test_health_idle_and_busy(self):
        studio = self.studio
        self.assertEqual(studio.health(), dict(status="starting", model=MODEL, device="CPU",
                                               portrait=None, busy=False, stage="idle", elapsedSeconds=0))
        studio.prepare(self.path)
        idle = dict(status="ready", model=MODEL, device="CUDA", portrait="GFPGAN v1.4",
                    busy=False, stage="idle", elapsedSeconds=0)
        self.assertEqual(studio.health(), idle)
        data = dict(personal=True, guide="private", strength="fast", framing="upper")
        job = "a" * 32
        with patch("service.local_ai.time.monotonic", return_value=0) as clock:
            def constraint(*args):
                clock.return_value = 12.5
                # 并发请求不能重置正在运行的计时；任务编号仅可通过专用进度接口使用。
                with self.assertRaises(Busy):
                    studio.refine(data, None, lambda: False, "b" * 32, 0)
                self.assertEqual(studio.progress(job)["stage"], "identity")
                self.assertEqual(studio.health(), dict(idle, busy=True, stage="identity", elapsedSeconds=12.5))
                studio.clear()
                self.assertTrue(studio.health()["busy"])
                return None

            studio.identity.constraint.side_effect = constraint
            self.assertIsNone(studio.refine(data, Mock(mode="RGB"), lambda: False, job, 0))
            studio.identity.constraint.assert_called_once()
        self.assertEqual(studio.health(), idle)

    def test_health_resets_after_exception_cancel_and_success(self):
        studio = self.studio
        idle = studio.health()
        data = dict(personal=True)
        studio.render = Mock(side_effect=[RuntimeError("private"), "late", "done"])

        def run(cancelled=lambda: False):
            return studio.refine(data, None, cancelled, "a" * 32, 0)

        with self.assertRaises(RuntimeError):
            run()
        self.assertEqual(studio.health(), idle)
        self.assertIsNone(run(Mock(side_effect=[False, True])))
        self.assertEqual(studio.health(), idle)
        self.assertEqual(run()["image"], "done")
        self.assertEqual(studio.health(), idle)

    def test_cancel_during_device_work_releases_slot_without_cpu_retry(self):
        studio = self.studio
        studio.prepare(self.path)
        data = dict(personal=True)
        stopped = False

        def render(*_):
            nonlocal stopped
            checkpoint()
            stopped = True
            checkpoint()
            self.fail("过期画面不应继续计算")

        studio._render = render
        self.assertIsNone(studio.refine(data, None, lambda: stopped, "a" * 32, 0))
        self.assertIsNone(cancel_check.get())
        self.assertFalse(studio.busy)
        self.assertFalse(studio.recent)
        self.cpu.assert_not_called()
        studio._render = Mock(return_value="next")
        self.assertEqual(studio.refine(data, None, lambda: False, "b" * 32, 0)["image"], "next")

    def test_cache_only_header_never_starts_inference(self):
        studio = self.studio
        studio.status = "ready"
        studio.render = Mock(return_value="result")
        data = dict(model="男模", framing="full", strength="fast", items=[], yaw=0)
        image = Mock()
        image.tobytes.return_value = b"guide"

        def post(cache_only, **overrides):
            handler = Mock(path="/refine", headers=HTTPMessage(), rfile=BytesIO(b"{}"))
            handler.server.studio = studio
            handler.cancelled.return_value = False
            handler.headers["X-Dayi-Local"] = "1"
            handler.headers["Content-Type"] = "application/json"
            handler.headers["Content-Length"] = "2"
            if cache_only:
                handler.headers["X-Dayi-Cache-Only"] = "1"
            with patch("service.local_ai.decode_request", return_value=(dict(data, **overrides), image)):
                Handler.do_POST(handler)
            handler.reply.assert_called_once()
            return handler.reply.call_args.args

        busy = (429, {"error": "busy"})
        self.assertEqual(post(True), busy)
        self.assertFalse(studio.busy)
        self.assertFalse(studio.recent)
        studio.render.assert_not_called()
        self.assertFalse(post(False)[1]["cached"])
        hit = (200, dict(image="result", seconds=0, cached=True))
        self.assertEqual(post(True), hit)
        self.assertEqual(post(True, regenerate=True), busy)
        self.assertEqual(post(True, personal=True), busy)
        self.assertEqual(post(True, yaw=15), busy)
        self.assertEqual(post(True), hit)
        self.assertFalse(studio.busy)
        self.assertEqual(len(studio.recent), 1)
        studio.render.assert_called_once()

    def test_cache_only_during_inference_does_not_preempt(self):
        studio = self.studio
        data = dict(model="女模", framing="upper", strength="natural", items=[], yaw=0)
        image = Mock()
        image.tobytes.return_value = b"guide"

        def request(yaw, cache_only=False):
            return studio.refine(dict(data, yaw=yaw), image, lambda: False, str(yaw), 0,
                                 cache_only=cache_only)

        def render(*args):
            self.assertEqual(request(0, True), dict(image="first", seconds=0, cached=True))
            with self.assertRaises(Busy):
                request(90, True)
            self.assertTrue(studio.busy)
            return "second"

        studio.render = Mock(return_value="first")
        request(0)
        studio.render.side_effect = render
        self.assertEqual(request(45)["image"], "second")
        self.assertFalse(studio.busy)
        self.assertEqual(studio.render.call_count, 2)

    def test_device_override(self):
        for value in ["cpu", " CPU ", "typo"]:
            with patch.dict(os.environ, DAYI_DEVICE=value):
                self.assertIsNone(cuda_pipeline(self.path))
        with patch.dict(os.environ, DAYI_DEVICE="AUTO"), patch.object(Path, "is_dir", return_value=False):
            self.assertIsNone(cuda_pipeline(self.path))

    def test_low_memory_before_cuda_initialization(self):
        with patch.dict(os.environ, DAYI_DEVICE="AUTO", CUDA_VISIBLE_DEVICES=""), \
                patch.object(Path, "is_dir", return_value=True), \
                patch("service.inference.windows_free_mib", return_value=2200):
            with self.assertRaises(LowVideoMemory):
                cuda_pipeline(self.path)

    def test_low_memory_defers_cuda_without_loading_twice(self):
        self.gpu.side_effect = [LowVideoMemory(), LowVideoMemory(), self.pipe]
        with patch("service.local_ai.time.monotonic", return_value=0) as clock:
            self.studio.prepare(self.path)
            self.studio._render = Mock(return_value="result")
            for t in [1, 60, 80, 121]:
                clock.return_value = t
                self.assertEqual(self.studio.render({}, None, lambda: False), "result")
                self.assertEqual(self.studio.device, "CPU" if t < 121 else "CUDA")
            self.assertEqual(self.gpu.call_count, 3)
            self.cpu.assert_called_once()

    def test_pressure_after_loading_switches_before_inference(self):
        self.studio.prepare(self.path)
        self.pipe.has_capacity.return_value = False
        self.studio._render = Mock(return_value="done")
        self.assertEqual(self.studio.render({}, None, lambda: False), "done")
        self.assertEqual(self.studio.device, "CPU")
        self.assertIsNotNone(self.studio._retry_cuda_at)
        self.studio._render.assert_called_once()
        self.release.assert_called_once()

    def test_cpu_fallback_keeps_new_requests_queued(self):
        studio = self.studio
        studio.prepare(self.path)
        self.pipe.has_capacity.return_value = False
        studio._render = Mock(return_value="done")

        def during_load(*args, **kwargs):
            self.assertTrue(studio.health()["busy"])
            handler = Mock(path="/refine", headers=HTTPMessage(), rfile=BytesIO(b"{}"))
            handler.server.studio = studio
            handler.headers["X-Dayi-Local"] = "1"
            handler.headers["X-Dayi-Cache-Only"] = "1"
            handler.headers["Content-Type"] = "application/json"
            handler.headers["Content-Length"] = "2"
            with patch("service.local_ai.decode_request", return_value=({}, None)), \
                    patch("service.local_ai.cache_key", return_value=b"uncached"):
                Handler.do_POST(handler)
            handler.reply.assert_called_once_with(429, {"error": "busy"})
            return Mock()

        self.cpu.side_effect = during_load
        result = studio.refine(dict(personal=True), None, lambda: False, "a" * 32, 0)
        self.assertEqual(result["image"], "done")
        self.cpu.assert_called_once()
        self.assertFalse(studio.busy)

    def test_windows_physical_memory_budget(self):
        cuda = Mock()
        cuda.mem_get_info.return_value = (7075 * 1024**2, 8188 * 1024**2)
        cuda.get_device_properties.return_value.uuid = "card-id"
        with patch("service.inference.sys.platform", "win32"), \
                patch("service.inference.subprocess.CREATE_NO_WINDOW", 0, create=True), \
                patch("service.inference.subprocess.run") as smi:
            smi.return_value.stdout = b"2910\n"
            self.assertEqual(available_memory_mib(cuda), 2910)
            self.assertIn("--id=GPU-card-id", smi.call_args.args[0])
            smi.return_value.stdout = b"8000"
            self.assertEqual(available_memory_mib(cuda), 7075)
            smi.side_effect = FileNotFoundError()
            self.assertEqual(available_memory_mib(cuda), 7075)

    def test_load_failures(self):
        self.portrait.side_effect = [RuntimeError("GPU 初始化错误"), Mock()]
        self.studio.prepare(self.path)
        self.assertEqual(self.studio.status, "ready")
        self.assertEqual(self.studio.device, "CPU")
        self.assertIs(self.studio.pipe, self.cpu.return_value)
        self.release.assert_called_once()

    def test_switch_once_and_retry(self):
        self.studio.prepare(self.path)
        self.assertEqual(self.studio.device, "CUDA")
        self.portrait.assert_called_once_with(self.path, self.pipe.encode, size=576)
        self.studio._render = Mock(side_effect=[CudaFailure(), "first", "second"])
        for expected in ("first", "second"):
            out = self.studio.render({}, None, lambda: False)
            self.assertEqual(out, expected)
            self.assertEqual(self.studio.device, "CPU")
        self.release.assert_called_once()
        self.cpu.assert_called_once()
        self.assertEqual(self.studio._render.call_count, 3)

    def test_cpu_fallback_unavailable(self):
        self.studio.prepare(self.path)
        self.studio._render = Mock(side_effect=CudaFailure())
        self.cpu.side_effect = RuntimeError("CPU 初始化错误")
        with self.assertRaises(RuntimeError):
            self.studio.render({}, None, lambda: False)
        self.assertEqual(self.studio.status, "failed")
        self.assertIsNone(self.studio.pipe)
        self.assertIsNone(self.studio.identity)

    def test_no_retry_after_cancel_or_postprocess_error(self):
        self.studio.prepare(self.path)
        self.studio._render = Mock(side_effect=[CudaFailure(), ValueError("后处理失败")])
        self.assertIsNone(self.studio.render({}, None, lambda: True))
        with self.assertRaises(ValueError):
            self.studio.render({}, None, lambda: False)
        self.assertEqual(self.studio.device, "CUDA")
        self.cpu.assert_not_called()
