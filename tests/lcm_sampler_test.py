"""不加载权重，按本机 GenAI 的随机序列验证 LCM 采样与回调。"""

import math
import unittest

import numpy as np
import openvino as ov
import openvino_genai as genai

from service.lcm_sampler import sample


class SamplerTests(unittest.TestCase):
    def setUp(self):
        self.moments = np.zeros((1, 8, 2, 3), dtype=np.float32)

    def test_schedule_and_guidance(self):
        for steps, strength, expected in [
            (5, .42, [419, 339, 259, 179, 99]),
            (4, .38, [379, 299, 199, 99]),
            (4, .21, [199, 159, 99, 59]),
            (2, .215, [199, 99]),
            (1, 1, [999]),
        ]:
            times = []

            def predict(x, t, embedding):
                times.append(t)
                self.assertIsInstance(t, int)
                self.assertEqual(x.dtype, np.float32)
                self.assertEqual(embedding.shape, (1, 256))
                self.assertEqual(embedding.dtype, np.float32)
                np.testing.assert_allclose(embedding[0, [0, 127, 128, 255]],
                                           [math.sin(7000), math.sin(.7), math.cos(7000),
                                            math.cos(.7)], atol=1e-6)
                return np.zeros_like(x)

            decoded = sample(self.moments, steps, strength, 8, 42, predict, None)
            self.assertEqual(times, expected)
            self.assertEqual(decoded.shape, (1, 4, 2, 3))
            self.assertEqual(decoded.dtype, np.float32)

    def test_random_order_and_boundary_scaling(self):
        # 用逐项生成的随机数和双精度标量公式独立核对每一步。
        gen = genai.CppStdGenerator(37)
        draws = [[gen.next() for _ in range(4)] for _ in range(3)]
        means = [0., .75, -1., .125]
        variances = [-3., .2, -1., 0.]
        moments = np.array(means + variances, np.float32).reshape(1, 8, 1, 1)
        clean = [(m + math.exp(.5 * v) * z) * .18215
                 for m, v, z in zip(means, variances, draws[0])]
        expected = []
        for t, noise in zip([79, 39], draws[1:]):
            start, end = math.sqrt(.00085), math.sqrt(.012)
            alpha = math.prod(1 - (start + (end - start) * j / 999) ** 2 for j in range(t + 1))
            signal, sigma = math.sqrt(alpha), math.sqrt(1 - alpha)
            xt = [signal * v + sigma * z for v, z in zip(clean, noise)]
            x0 = [(v - sigma * .25) / signal for v in xt]
            denom = (10 * t) ** 2 + .25
            clean = [10 * t * a / math.sqrt(denom) + .25 * b / denom for a, b in zip(x0, xt)]
            expected.append(clean)

        states = []

        def callback(i, total, tensor):
            self.assertEqual((i, total), (len(states), 2))
            self.assertIsInstance(tensor, ov.Tensor)
            states.append(tensor.data.copy().ravel())
            tensor.data.fill(100 if i == 0 else .18215)

        result = sample(moments, 2, .08, 8., 37, lambda x, *_: np.full_like(x, .25), callback)
        np.testing.assert_allclose(states, expected, atol=3e-6)
        np.testing.assert_array_equal(result, np.ones((1, 4, 1, 1), np.float32))

    def test_cancel_and_guards(self):
        calls = []

        def predict(x, t, _):
            calls.append(t)
            return x

        for strength in [.0, .02, 1.1]:
            with self.assertRaises(ValueError):
                sample(self.moments, 4, strength, 8., 0, predict, None)
        self.assertIsNone(sample(self.moments, 4, .38, 8., 0, predict, lambda i, *_: i == 1))
        self.assertEqual(calls, [379, 299])
