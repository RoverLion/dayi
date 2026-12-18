"""用 CUDA 执行项目锁定的 DreamShaper IR 子图。只支持这一版 UNet 和 VAE。"""

from collections import Counter

import numpy as np
import openvino as ov
import torch
from torch.nn import functional as F

if __package__:
    from .inference import checkpoint
else:
    from inference import checkpoint


def _compute(op, attrs, x, *args):
    # 形状和索引运算留在主机，避免通过 GPU 读回尺寸而同步每个网络层。
    if op == "ShapeOf":
        return np.array(x.shape, dtype=np.int64)
    if op == "Gather":
        return np.take(x, args[0], axis=args[1].item())
    if op == "Convert":
        if attrs["destination_type"] == "i32":
            return x.astype(np.int32)
        # 时间步的正弦编码对舍入敏感，整数时间步先转单精度。
        return x.float() if x.dtype == torch.int64 else x.half()
    if op == "Divide":
        return x // args[0]
    if op == "Mod":
        return x % args[0]
    if op == "Greater":
        return x > args[0]
    if op == "Add":
        return x + args[0]
    if op == "Subtract":
        return x - args[0]
    if op == "Multiply":
        return x * args[0]
    if op == "Concat":
        if isinstance(x, torch.Tensor):
            return torch.cat((x, *args), dim=attrs["axis"])
        return np.concatenate((x, *args), axis=attrs["axis"])
    if op == "Broadcast":
        return x.expand(tuple(args[0]))
    if op == "Slice":
        start, stop, stride, axis = (arg.item() for arg in args)
        if axis != 1:
            raise ValueError("不支持的时间步切片")
        return x[:, start:stop:stride]
    if op == "Sin":
        return x.sin().half()
    if op == "Cos":
        return x.cos().half()
    if op == "Transpose":
        return x.permute(args[0].tolist())
    if op == "Unsqueeze":
        return x.unsqueeze(args[0].item())
    if op == "Reshape":
        shape = args[0].tolist()
        if attrs["special_zero"]:
            shape = [dim or x.shape[i] for i, dim in enumerate(shape)]
        return x.reshape(shape)
    if op == "VariadicSplit":
        axis = args[0].item()
        sizes = args[1].tolist()
        if -1 in sizes:
            sizes[sizes.index(-1)] = x.size(axis) - sum(sizes) - 1
        return x.split(sizes, dim=axis)
    if op == "Convolution":
        before, after = attrs["pads_begin"], attrs["pads_end"]
        if before != after:
            x = F.pad(x, (before[1], after[1], before[0], after[0]))
            before = 0
        return F.conv2d(x, args[0], stride=attrs["strides"], padding=before,
                        dilation=attrs["dilations"])
    if op == "MatMul":
        if attrs["transpose_a"]:
            x = x.transpose(-1, -2)
        if not attrs["transpose_b"]:
            raise ValueError("不支持的线性层权重")
        return F.linear(x, args[0])
    if op == "Swish":
        return F.silu(x)
    if op == "Gelu":
        return F.gelu(x)
    if op == "MVN":
        return F.layer_norm(x, (x.size(-1),), eps=attrs["eps"])
    if op == "GroupNormalization":
        return F.group_norm(x, attrs["num_groups"], args[0], args[1], attrs["epsilon"])
    if op == "ScaledDotProductAttention":
        return F.scaled_dot_product_attention(x, *args)
    if op == "Interpolate":
        if attrs["shape_calculation_mode"] == "scales":
            return F.interpolate(x, scale_factor=2., mode="nearest")
        return F.interpolate(x, size=args[0].tolist(), mode="nearest")
    raise ValueError(f"未支持的 IR 算子 {op}")


def _constant(array, packed=False):
    if array.dtype.kind in "ib":
        return array.copy()
    x = torch.from_numpy(array.copy()).to("cuda")
    # 唯一的时间步频率表。其余参数包括卷积的量化值统一转为半精度。
    if not packed and x.shape != (1, 160):
        x = x.half()
    if x.ndim == 4:
        x = x.contiguous(memory_format=torch.channels_last)
    return x


class CudaGraph:
    """加载时折叠静态反量化子图，推理时仅保留还有消费者的中间张量。"""

    def __init__(self, path, compact=False):
        net = ov.Core().read_model(str(path / "openvino_model.xml"))
        nodes = net.get_ordered_ops()
        self.params = [(node.get_instance_id(), 0) for node in net.get_parameters()]
        self.program = []
        self.weights = {}
        constants = {}
        sources = [[(v.get_node().get_instance_id(), v.get_index()) for v in node.input_values()]
                   for node in nodes]
        uses = Counter(key for keys in sources for key in keys)
        for node, inputs in zip(nodes, sources):
            op = node.get_type_name()
            outputs = [(node.get_instance_id(), i) for i in range(node.get_output_size())]
            if op == "Parameter":
                continue
            if op == "Result":
                self.result, = inputs
                continue
            if op == "Constant":
                data = node.data
                # 显存紧张时，大权重常驻 uint8，保留 IR 中本层的反量化指令。
                # 这样每次只展开正在计算的那一层，零点和缩放因子仍在加载时折叠。
                if compact and data.dtype == np.uint8 and data.nbytes >= 256 * 1024:
                    self.weights[outputs[0]] = _constant(data, packed=True)
                else:
                    constants[outputs[0]] = _constant(data)
                continue
            attrs = node.get_attributes()
            uses.subtract(inputs)
            release = [key for key in set(inputs) if uses[key] == 0]
            if all(key in constants for key in inputs):
                constants[outputs[0]] = _compute(op, attrs, *(constants[key] for key in inputs))
            else:
                for key in inputs:
                    if key in constants:
                        self.weights[key] = constants[key]
                self.program.append((op, attrs, inputs, outputs, release))
            for key in release:
                constants.pop(key, None)

    def __call__(self, *args, checkpoint_interval=0):
        values = self.weights.copy()
        values.update(zip(self.params, args, strict=True))
        for index, (op, attrs, inputs, outputs, release) in enumerate(self.program):
            # 只在提交计算前检查连接，避免强制同步正在繁忙的显卡。
            if checkpoint_interval and index % checkpoint_interval == 0:
                checkpoint()
            out = _compute(op, attrs, *(values[key] for key in inputs))
            if len(outputs) == 1:
                values[outputs[0]] = out
            else:
                values.update(zip(outputs, out, strict=True))
            for key in release:
                del values[key]
        return values[self.result]
