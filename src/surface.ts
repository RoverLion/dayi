import { vertexFloats as stride, type Mesh } from './tailor.ts'

// 以摆姿后的轮廓为准，每条公共边只插入一个顶点。角膜、睫毛和可换衣片保持原拓扑。
// 曲线中点由两端切平面决定，限制位移，避免近距离查看鼻翼、唇缘和指缝时出现尖刺。
export function refineSurface(mesh: Mesh): Mesh {
  const { vertices: v, indices: faces, material } = mesh
  const skin = material === 'skin' || (material === 'clay' && mesh.slot === '人体')
  if (!skin && material !== 'hair') return mesh
  const initial = v.length / stride
  if (!faces.length || initial > 16000) return mesh
  const expanded = new Float32Array(Math.min(65535, initial + faces.length) * stride)
  expanded.set(v)
  const indices = new Uint16Array(faces.length * 4)
  const ids = new Map<number, number>()
  let count = initial
  function split(a: number, b: number) {
    const key = Math.min(a, b) * 65536 + Math.max(a, b)
    const hit = ids.get(key)
    if (hit !== undefined) return hit
    const ia = a * stride,
      ib = b * stride
    const id = count++,
      k = id * stride
    ids.set(key, id)
    for (let j = 0; j < stride; j++) expanded[k + j] = (v[ia + j] + v[ib + j]) * 0.5
    const x = v[ib] - v[ia],
      y = v[ib + 1] - v[ia + 1],
      z = v[ib + 2] - v[ia + 2]
    const d = Math.hypot(x, y, z)
    const dot = (i: number) => v[i + 3] * x + v[i + 4] * y + v[i + 5] * z
    const u = dot(ia),
      w = dot(ib)
    const length = Math.hypot(expanded[k + 3], expanded[k + 4], expanded[k + 5])
    if (length > 0.00001) for (let j = 3; j < 6; j++) expanded[k + j] /= length
    const smooth = Math.max(0, Math.min(1, (length - 0.75) * 5))
    const factor =
      0.125 * smooth * Math.min(1, (skin ? 0.00088 : 0.00127) / Math.max(0.00001, d * 0.11))
    for (let j = 0; j < 3; j++) expanded[k + j] += factor * (v[ib + j + 3] * w - v[ia + j + 3] * u)
    return id
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i],
      b = faces[i + 1],
      c = faces[i + 2]
    const p = split(a, b),
      q = split(b, c),
      r = split(c, a)
    if (count > 65535) return mesh
    indices.set([a, p, r, p, b, q, r, q, c, p, q, r], 4 * i)
  }
  // 已经在姿态空间，返回只供绘制的网格，防止二次套用旧的手臂权重。
  return { ...mesh, vertices: expanded.subarray(0, count * stride), indices, armWeights: undefined }
}
