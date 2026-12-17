import { calculateNormals, vertexFloats as S, type Mesh } from './tailor.ts'

const tau = 2 * Math.PI
function ramp(x: number, a: number, b: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 两种底模的头、身均已使用身高坐标。仅替换颈圈以上，五官仍使用原皮肤图集。
export function joinHead(body: Mesh, face: Mesh, male: boolean): Mesh {
  const data: number[] = []
  const faces: number[] = []
  const weights: number[] = []
  const angle = (i: number) => Math.atan2(data[i * S], data[i * S + 2] + 0.0085)

  // 按三角形裁切。相邻两面反向经过同一条边时复用交点，颈圈没有重复点和开边。
  function clip(mesh: Mesh, h: number, upper: boolean) {
    const v = mesh.vertices,
      t = mesh.indices
    const plane = h - 0.5
    const inside = new Int32Array(v.length / S).fill(-1)
    const crossings = new Map<number, number>()
    for (let j = 0; j < v.length; j += S) {
      if (v[j + 1] >= plane !== upper) continue
      inside[j / S] = data.length / S
      for (let k = 0; k < S; k++) data.push(k >= 3 && k <= 5 ? 0 : v[j + k])
      weights.push(upper ? 0 : (mesh.armWeights?.[j / S] ?? 0))
    }
    function cut(a: number, b: number) {
      const key = Math.min(a, b) * 65536 + Math.max(a, b)
      const old = crossings.get(key)
      if (old !== undefined) return old
      const i = data.length / S
      crossings.set(key, i)
      const p = a * S,
        q = b * S
      const u = (plane - v[p + 1]) / (v[q + 1] - v[p + 1])
      for (let k = 0; k < S; k++) {
        data.push(k >= 3 && k <= 5 ? 0 : v[p + k] + (v[q + k] - v[p + k]) * u)
      }
      weights.push(0)
      return i
    }
    for (let i = 0; i < t.length; i += 3) {
      const a = inside[t[i]],
        b = inside[t[i + 1]],
        c = inside[t[i + 2]]
      if (a >= 0 && b >= 0 && c >= 0) {
        faces.push(a, b, c)
      } else if (a >= 0 || b >= 0 || c >= 0) {
        const polygon: number[] = []
        for (let k = 0; k < 3; k++) {
          const p = t[i + k],
            q = t[i + ((k + 1) % 3)]
          if (inside[p] >= 0) polygon.push(inside[p])
          if (inside[p] >= 0 !== inside[q] >= 0) polygon.push(cut(p, q))
        }
        for (let k = 2; k < polygon.length; k++) faces.push(polygon[0], polygon[k - 1], polygon[k])
      }
    }
    return [...crossings.values()].sort((a, b) => angle(a) - angle(b))
  }

  const lower = clip(body, 0.854, false)
  const boundary = data.length / S
  const upper = clip(face, male ? 0.8564 : 0.857, true)
  if (lower.length < 3 || upper.length < 3 || weights.length > 65535) {
    throw new Error('头身网格的颈圈无效')
  }

  // 两环密度不同。按边中点角度推进，每次只消耗一条边，保持环的绕向与共享索引。
  const prev = (ring: number[], i: number) => ring[i ? i - 1 : ring.length - 1]
  function mid(ring: number[], i: number) {
    if (i === ring.length) return Infinity
    return angle(prev(ring, i)) + angle(ring[i]) - (i === 0 ? tau : 0)
  }
  let l = 0,
    u = 0
  while (l < lower.length || u < upper.length) {
    const a = prev(lower, l),
      b = prev(upper, u)
    if (mid(lower, l) < mid(upper, u)) faces.push(a, lower[l++], b)
    else faces.push(a, upper[u++], b)
  }

  // 用共同的椭圆截面消除人台较宽的颈根与原头型之间的台阶，保留下颌底面的前倾。
  const tone = [6, 7, 8, 12].map(
    (k) => upper.reduce((sum, i) => sum + data[i * S + k], 0) / upper.length,
  )
  for (let j = 0; j < data.length; j += S) {
    const h = data[j + 1] + 0.5
    if (h <= 0.8 || h >= 0.884) continue
    const x = data[j],
      z = data[j + 2]
    const onBody = j / S < boundary
    const front = ramp(z, -0.004, 0.019)
    const end = 0.884 - front * (male ? 0.022 : 0.02)
    const blend = onBody
      ? ramp(h, 0.821 - 0.021 * front, 0.847 - 0.013 * front)
      : ramp(h, end, 0.857)
    const dz = z + 0.0085
    const rx = male ? 0.0295 : 0.02465
    const rz = male ? 0.02925 : 0.0245
    const radial = Math.hypot(x / rx, dz / rz)
    if (radial < 1e-6) continue
    const scale = 1 + blend * (1 / radial - 1)
    // 下颌前缘的坡度随高度增加，先弯向喉部再接回下巴，消除拼接处的高光横纹。
    const chin = Math.max(0, h - (male ? 0.8505 : 0.853))
    const throat = chin ** 2 * (male ? 68 : 42) * Math.max(0, dz / (rz * radial)) ** 5
    data[j] *= scale
    data[j + 2] = dz * scale - 0.0085 + blend * ((h - 0.854) * 0.045 + throat)
    const fade = onBody ? ramp(h, 0.82, 0.852) : ramp(h, 0.868, 0.857)
    for (let k = 0; k < 3; k++) data[j + 6 + k] += fade * (tone[k] - data[j + 6 + k])
    data[j + 12] += fade * (tone[3] - data[j + 12])
  }
  const vertices = Float32Array.from(data)
  const indices = Uint16Array.from(faces)
  calculateNormals(vertices, indices)
  return {
    ...body,
    vertices,
    indices,
    armWeights: Uint8Array.from(weights),
    texture: face.texture,
    material: 'skin',
  }
}
