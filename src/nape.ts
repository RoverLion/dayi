import { femaleNape, maleNape } from './neckProfile.ts'
import { poseUpperBody } from './pose.ts'
import { vertexFloats as stride } from './tailor.ts'

function smooth(x: number, a: number, b: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 取当前模型摆姿后的后颈中线，将参考曲线配准到本人的颈根与枕下，不使用固定点号。
export function shapeNape(v: Float32Array, indices: Uint16Array, male: boolean) {
  const profile = male ? maleNape : femaleNape
  // 先在原始头部上处理枕骨。后续肩宽变化不会沿相邻面传到头部。
  relax(
    v,
    indices,
    4,
    (x, h, z) =>
      0.4 *
      smooth(h, 0.864, 0.888) *
      smooth(h, 0.938, 0.904) *
      smooth(z, -0.01, -0.032) *
      smooth(x, 0.044, 0.026),
  )
  const axis = []
  for (let j = 0; j < v.length; j += stride) {
    const h = v[j + 1] + 0.5
    if (h < 0.81 || h > 0.897 || Math.abs(v[j]) > 0.0015 || v[j + 2] > -0.02) continue
    const [x, y, z] = poseUpperBody(v[j], h, v[j + 2])
    axis.push({ h, x, y, z, dx: 0, dz: 0 })
  }
  axis.sort((a, b) => a.h - b.h)
  if (axis.length < 4) return
  const start = axis[0],
    end = axis[axis.length - 1]
  if (end.y - start.y < 0.05) return
  for (const p of axis) {
    const t = (p.y - start.y) / (end.y - start.y)
    const at = Math.min(1, Math.max(0, t)) * (profile.length - 1)
    const i = Math.min(profile.length - 2, Math.floor(at))
    const depth = profile[i] + (at - i) * (profile[i + 1] - profile[i])
    // 参考模型站姿的前倾更大，保留当前姿势的两端位置，只迁移部分中段曲率。
    p.dz = start.z + (end.z - start.z) * t + depth * (male ? 0.39 : 0.385) * 0.00001 - p.z
    p.dx = start.x + (end.x - start.x) * t - p.x
  }
  // 从中心向颈侧渐隐。只调整后颈，耳朵和肩部沿用当前骨架。
  for (let j = 0; j < v.length; j += stride) {
    const x = Math.abs(v[j]),
      h = v[j + 1] + 0.5,
      z = v[j + 2]
    if (h <= 0.818 || h >= 0.879 || x > 0.048 || z > 0.005) continue
    const r = axis.findIndex((p) => p.h >= h)
    if (r > 0) {
      const a = axis[r - 1],
        b = axis[r]
      const ratio = (h - a.h) / (b.h - a.h)
      const blend =
        smooth(h, 0.828, 0.848) *
        smooth(h, 0.879, 0.866) *
        smooth(x, male ? 0.031 : 0.044, male ? 0.019 : 0.024)
      v[j + 2] += blend * smooth(z, 0.002, -0.025) * (a.dz + (b.dz - a.dz) * ratio)
      v[j] += blend * smooth(z, 0.002, -0.018) * (a.dx + (b.dx - a.dx) * ratio)
    }
  }
  relax(
    v,
    indices,
    male ? 3 : 5,
    (x, h, z) =>
      0.53 *
      smooth(h, male ? 0.832 : 0.825, 0.845) *
      smooth(h, 0.879, 0.858) *
      smooth(z, 0.005, -0.013) *
      smooth(x, male ? 0.035 : 0.045, male ? 0.023 : 0.032),
  )
}

function relax(
  v: Float32Array,
  indices: Uint16Array,
  passes: number,
  weight: (x: number, h: number, z: number) => number,
) {
  const active = new Map<number, number>()
  const weights: number[] = []
  for (let j = 0; j < v.length; j += stride) {
    const h = v[j + 1] + 0.5
    if (h <= 0.82 || h >= 0.94) continue
    const mask = weight(Math.abs(v[j]), h, v[j + 2])
    if (mask > 0) {
      active.set(j, weights.length)
      weights.push(mask)
    }
  }
  // 收集一次相邻边，每轮同时更新。短边权重高，避免少数长边把头部或领口拉向颈侧。
  const edges: number[] = []
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i] * stride,
      k = active.get(a)
    if (k !== undefined) edges.push(a, indices[i % 3 === 2 ? i - 2 : i + 1] * stride, k * 4)
  }
  const offsets = new Float32Array(4 * weights.length)
  for (let pass = 0; pass < passes; pass++) {
    offsets.fill(0)
    for (let i = 0; i < edges.length; i += 3) {
      const a = edges[i],
        b = edges[i + 1],
        k = edges[i + 2]
      const dx = v[b] - v[a],
        dy = v[b + 1] - v[a + 1],
        dz = v[b + 2] - v[a + 2]
      const w = 1 / Math.max(0.001, Math.sqrt(dx * dx + dy * dy + dz * dz))
      offsets[k] += w * dx
      offsets[k + 1] += w * dy
      offsets[k + 2] += w * dz
      offsets[k + 3] += w
    }
    for (const [j, id] of active) {
      const w = weights[id] / (offsets[id * 4 + 3] || 1)
      for (let c = 0; c < 3; c++) v[j + c] += w * offsets[id * 4 + c]
    }
  }
}
