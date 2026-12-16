import { vertexFloats as stride, type Mesh } from './tailor.ts'
import type { Cloud } from './splats.ts'
import { fabricMode } from './textile.ts'

// 麻花经线按同一张布料的展开弧长起伏。抬高绞花，避开门襟、扣眼和内搭。
// 输入是换装缓存。只在临时副本上做位移，再由站姿变形统一重算法线。
export function knitRelief(source: Mesh): Mesh {
  const uv = source.clothUV
  if (!uv || fabricMode(source.garment) !== 1) return source
  const v = source.vertices.slice()
  for (let i = 0, j = 0; i < v.length; i += stride, j += 3) {
    if (uv[j + 2] > 1) continue
    const u = uv[j],
      y = uv[j + 1]
    const twist = ((1 - y) * Math.PI * 8) / 0.099
    const phase = (u / 0.099 + 0.004) * 6 * Math.PI + 0.148 * Math.sin(twist)
    const height = 0.00067 * (1 - Math.cos(phase)) * (0.91 + 0.16 * Math.sin(twist + phase))
    const seam = uv[j + 2] === 1 ? 1 : Math.min(1, Math.max(0, (Math.abs(u) - 0.01) / 0.01))
    // 袖山汇合处织物被缝线压平，不把隐藏的三角形顶出肩部。
    const lift = height * seam * Math.max(0, Math.min(1, (0.796 - y) / 0.034))
    v[i] += v[i + 3] * lift
    v[i + 1] += v[i + 4] * lift
    v[i + 2] += v[i + 5] * lift
  }
  return { ...source, vertices: v }
}

// 在已变形衣片上固定抽样，计算各向异性三维高斯的长轴与协方差。悬起的短绒只出现在纱线表面。
export function woolCloud(mesh: Mesh): Cloud | undefined {
  const uv = mesh.clothUV,
    v = mesh.vertices,
    indices = mesh.indices
  const mode = fabricMode(mesh.garment)
  if (!uv || (mode !== 1 && mode !== 2)) return
  const count = 9600,
    pts = new Float32Array(13 * count)
  let seed = 11
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  let k = 0
  for (let tries = 0; tries < 2 * count && k < count; tries++) {
    const tri = 3 * Math.floor((random() * indices.length) / 3)
    const a = indices[tri] * stride,
      b = indices[tri + 1] * stride,
      c = indices[tri + 2] * stride
    if (
      uv[indices[tri] * 3 + 2] > 2 ||
      uv[indices[tri + 1] * 3 + 2] > 2 ||
      uv[indices[tri + 2] * 3 + 2] > 2
    )
      continue
    const r = Math.sqrt(random()),
      s = random() * r
    const at = (j: number) => v[a + j] * (1 - r) + v[b + j] * (r - s) + v[c + j] * s
    const x = at(3),
      y = at(4),
      z = at(5)
    const step = 0.00017 + 0.00061 * random()
    const twist = random() * Math.PI * 2,
      cos = Math.cos(twist),
      sin = Math.sin(twist)
    const length = 0.0005 + 0.00061 * random()
    const u = length * (z * cos - x * y * sin + 0.26 * x)
    const w = length * ((1 - y * y) * sin + 0.26 * y)
    const t = length * (-x * cos - y * z * sin + 0.26 * z)
    const rad = (0.000093 + 0.000097 * random()) ** 2
    const light = 0.58 + 0.47 * Math.max(0, -0.39 * x + 0.7 * y + 0.61 * z)
    const strength = 0.65 + random() * 0.78
    const shade = (j: number) => Math.min(1, light * (0.085 + strength * at(j)))
    pts.set(
      [
        at(0) + step * x,
        at(1) + step * y,
        at(2) + step * z,
        shade(6),
        shade(7),
        shade(8),
        0.21 + random() * 0.32,
        u * u + rad,
        u * w,
        u * t,
        w * w + rad,
        w * t,
        t * t + rad,
      ],
      13 * k++,
    )
  }
  if (k) return { count: k, pts: pts.subarray(0, k * 13) }
}

export function combineClouds(hair?: Cloud, wool?: Cloud): Cloud | undefined {
  if (!hair || !wool) return hair || wool
  const pts = new Float32Array(hair.pts.length + wool.pts.length)
  pts.set(hair.pts)
  pts.set(wool.pts, hair.pts.length)
  return { count: hair.count + wool.count, pts }
}
