import { armVolume } from './bodyBlock.ts'
import { calculateNormals, vertexFloats as S, type Figure, type Mesh } from './tailor.ts'

function smooth(x: number, a: number, b: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 在肘腕之间接回原手掌。手腕以下不做缩放或旋转，继续使用原先的指节弯曲、提包坐标。
export function joinHands(body: Mesh, original: Mesh, f: Figure): Mesh {
  if (body.material !== 'skin' || !body.armWeights || !original.armWeights) return body
  const data: number[] = [],
    faces: number[] = [],
    weights: number[] = []
  const volume = armVolume(f)
  const atWrist = 0.55,
    atElbow = 0.55514
  const axisX = (h: number) => f.arm(h) + (f.male ? -0.0015 : 0.00065) - (h - 0.552) * 0.07
  const axisZ = (h: number) => (f.male ? 0.00055 : -0.00075) - (h - 0.552) * 0.115

  // 先按手臂权重限定切面，保证身侧、骨盆和腿部的面全部原样保留。
  function clip(mesh: Mesh, w: Uint8Array, height: number, hand: boolean) {
    const { vertices: v, indices: t } = mesh
    const plane = height - 0.5
    const kept = new Int32Array(v.length / S).fill(-1)
    const edges = new Map<number, number>()
    const rings: number[][] = [[], []]
    for (let i = 0; i < kept.length; i++) {
      const j = i * S,
        weight = w[i]
      if ((weight > 127 && v[j + 1] < plane) !== hand) continue
      kept[i] = weights.length
      weights.push(weight)
      for (let k = 0; k < S; k++) data.push(k >= 3 && k <= 5 ? 0 : v[j + k])
    }
    function cut(a: number, b: number) {
      const key = Math.min(a, b) * 65536 + Math.max(a, b)
      const prev = edges.get(key)
      if (prev !== undefined) return prev
      // 切边必须完全位于同一只前臂上，拒绝错误的骨骼权重穿过身体。
      if (w[a] < 128 || w[b] < 128 || v[a * S] * v[b * S] <= 0) {
        throw new Error('前臂切面超出手臂权重范围')
      }
      const p = a * S,
        q = b * S
      const u = (plane - v[p + 1]) / (v[q + 1] - v[p + 1])
      const index = weights.length
      edges.set(key, index)
      weights.push(255)
      rings[v[p] < 0 ? 0 : 1].push(index)
      for (let k = 0; k < S; k++) {
        data.push(k >= 3 && k <= 5 ? 0 : v[p + k] + u * (v[q + k] - v[p + k]))
      }
      return index
    }
    for (let i = 0; i < t.length; i += 3) {
      const a = kept[t[i]],
        b = kept[t[i + 1]],
        c = kept[t[i + 2]]
      if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c)
      else if (a >= 0 || b >= 0 || c >= 0) {
        const poly: number[] = []
        for (let k = 0; k < 3; k++) {
          const p = t[i + k],
            q = t[i + ((k + 1) % 3)]
          if (kept[p] >= 0) poly.push(kept[p])
          if (kept[p] >= 0 !== kept[q] >= 0) poly.push(cut(p, q))
        }
        faces.push(poly[0], poly[1], poly[2])
        if (poly.length === 4) faces.push(poly[0], poly[2], poly[3])
      }
    }
    return rings
  }

  // 两道切面均避开原网格的顶点层，避免沿近乎重合的边切出零面积三角形。
  const elbows = clip(body, body.armWeights, atElbow, false)
  const boundary = weights.length
  const wrists = clip(original, original.armWeights, atWrist, true)
  if (weights.length > 65535 || [...elbows, ...wrists].some((ring) => ring.length < 3)) {
    throw new Error('前臂接缝网格无效')
  }
  const tones = elbows.map((ring) =>
    [6, 7, 8].map((k) => ring.reduce((sum, i) => sum + data[i * S + k], 0) / ring.length),
  )

  // 两侧共用随体型变化的前臂截面，朝肘部逐渐放宽，保留腕骨至指尖的原有肤色变化。
  for (let i = 0; i < weights.length; i++) {
    const j = i * S,
      h = data[j + 1] + 0.5
    if (weights[i] < 128 || h <= 0.49 || h >= 0.605) continue
    const hand = i >= boundary,
      x = data[j]
    const blend = hand ? smooth(h, 0.49, atWrist) : smooth(h, 0.605, atElbow)
    const dx = x - Math.sign(x) * axisX(h),
      dz = data[j + 2] - axisZ(h)
    const growth = 1 + volume(h)
    const rx = ((f.male ? 0.0196 : 0.01815) + 0.115 * (h - 0.552)) * growth
    const rz = ((f.male ? 0.01935 : 0.018) + 0.096 * (h - 0.552)) * growth
    const delta = blend * (1 / Math.hypot(dx / rx, dz / rz) - 1)
    data[j] += dx * delta
    data[j + 2] += dz * delta
    if (hand) {
      const tone = tones[x < 0 ? 0 : 1]
      for (let c = 0; c < 3; c++) data[j + 6 + c] += (tone[c] - data[j + 6 + c]) * blend
    }
  }

  // 每个前臂单独沿外法向缝合，角度相近的边优先配对，保留两侧各自的采样密度。
  for (let side = 0; side < 2; side++) {
    const angle = (i: number) => {
      const j = i * S,
        h = data[j + 1] + 0.5
      return Math.atan2(data[j] - (side ? 1 : -1) * axisX(h), data[j + 2] - axisZ(h))
    }
    const sort = (a: number, b: number) => angle(a) - angle(b)
    const low = wrists[side].sort(sort),
      high = elbows[side].sort(sort)
    const prev = (ring: number[], i: number) => ring[i ? i - 1 : ring.length - 1]
    function mid(ring: number[], i: number) {
      if (i === ring.length) return Infinity
      return angle(prev(ring, i)) + angle(ring[i]) - (i ? 0 : Math.PI * 2)
    }
    let l = 0,
      u = 0
    while (l < low.length || u < high.length) {
      const a = prev(low, l),
        b = prev(high, u)
      if (mid(low, l) < mid(high, u)) faces.push(a, low[l++], b)
      else faces.push(a, high[u++], b)
    }
  }
  const vertices = Float32Array.from(data),
    indices = Uint16Array.from(faces)
  calculateNormals(vertices, indices)
  return { ...body, vertices, indices, armWeights: Uint8Array.from(weights) }
}
