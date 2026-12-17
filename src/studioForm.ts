import { toByteArray } from 'base64-js'
import {
  type Human,
  type Model,
  type PackedPart,
  figureProfile,
  humanMesh,
  isClay,
} from './human.ts'
import {
  calculateNormals,
  proportions,
  vertexFloats as S,
  type Figure,
  type Mesh,
} from './tailor.ts'
import { armVolume } from './bodyBlock.ts'
import { joinHands } from './wristJoin.ts'
import { joinHead } from './neckJoin.ts'
import { portraitTone } from './skin.ts'
import type { Raster } from './vision'

function smooth(x: number, a: number, b: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 从原人台读取一体式网格。无穿搭的白模保留商店原站姿，其他情况下将腕、肘、踝对齐衣物锚点。
function mannequin([packed, faces]: PackedPart, f: Figure, rest: boolean, skin?: Raster): Mesh {
  const base = proportions(figureProfile({}, f.male ? '男模' : '女模'), {})
  const volume = armVolume(f)
  const bytes = toByteArray(packed)
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const count = bytes.length / 14
  const v = new Float32Array(count * S)
  const arr = toByteArray(faces)
  const indices = new Uint16Array(arr.buffer, arr.byteOffset, arr.byteLength / 2)
  const armWeights = new Uint8Array(count)
  const tone = portraitTone(skin, f.male)
  for (let i = 0; i < count; i++) {
    const k = i * 14,
      j = i * S
    let x = data.getInt16(k, true) / 29000,
      h = data.getInt16(k + 2, true) / 29000 + 0.5,
      z = data.getInt16(k + 4, true) / 29000
    const arm = bytes[k + 10] / 255
    armWeights[i] = bytes[k + 10]
    const sign = Math.sign(x)
    if (!rest) {
      const upper = smooth(h, 0.32, 0.61) * smooth(h, 0.79, 0.678)
      const wrist = smooth(h, 0.68, 0.51)
      const ankle = smooth(h, 0.35, 0.06)
      const side = smooth(h, 0.785, 0.685)
      x += sign * ((0.017 + (f.male ? 0.034 : 0.021) * wrist) * side * arm + 0.012 * ankle)
      z +=
        arm * side * (0.02 - 0.017 * wrist) +
        (1 - arm) * (-0.019 * upper + 0.023 * ankle) +
        0.008 * smooth(h, 0.735, 0.8) * smooth(h, 0.859, 0.828)
      h -= 0.028 * smooth(h, 0.31, 0.506) * smooth(h, 0.867, 0.836)
      // 人台的上臂贴在背侧，把肱骨轴线移到短袖与泡泡袖的中心。
      const upperArm = arm * smooth(h, 0.63, 0.704) * smooth(h, 0.793, 0.727)
      x += sign * 0.003 * upperArm
      z += (f.male ? 0.014 : 0.01) * upperArm
      // 人台腋下低于原版袖窿，抬高这段连接曲面，让短袖的切口落在完整的上臂上。
      const pit = smooth(h, 0.57, 0.675) * smooth(h, 0.792, 0.693)
      h += 0.034 * pit * smooth(Math.abs(x), 0.043, 0.085)
    }
    if (h < 0.845) {
      const hWa = smooth(h, 0.51, 0.619)
      const hCh = smooth(h, 0.616, 0.724)
      const shoulder = smooth(h, 0.725, 0.8)
      const fade = smooth(h, 0.845, 0.79)
      const leg = smooth(h, 0.081, 0.41)
      const gain = (pelvis: number, waist: number, chest: number, sh: number) =>
        1 +
        (pelvis - 1 + (waist - pelvis) * hWa + (chest - waist) * hCh + (sh - chest) * shoulder) *
          fade *
          leg
      const sx = gain(f.hip / base.hip, f.wa / base.wa, f.ch / base.ch, f.sh / base.sh)
      const sz = gain(f.hd / base.hd, f.wd / base.wd, f.cd / base.cd, 1)
      const dx = sign * (f.arm(h) - base.arm(h))
      const weight = arm * smooth(h, 0.814, 0.755)
      const axis = rest ? 0.123 - 0.024 * smooth(h, 0.51, 0.72) : base.arm(h)
      const delta = volume(h)
      x += ((x - sign * axis) * delta + dx) * weight + x * (sx - 1) * (1 - weight)
      z *= 1 + delta * weight + (sz - 1) * (1 - weight)
      h += (f.crotch - base.crotch) * leg * smooth(h, 0.659, 0.471) * (1 - weight)
    }
    v[j] = x
    v[j + 1] = h - 0.5
    v[j + 2] = z
    const gain = 0.96 + 0.052 * smooth(h, 0.795, 0.871)
    for (let k = 0; k < 3; k++) v[j + 6 + k] = skin ? (tone[k] * gain) / 255 : 0.93
    v[j + 12] = 1
  }
  calculateNormals(v, indices)
  return { slot: '人体', vertices: v, indices, armWeights, material: 'clay', rest }
}

// 腰头沿真实骨盆的各个方向留出穿着余量。只改新生成的衣片，复用缓存时不二次放大。
export function fitStudioGarment(skin: Mesh, g: Mesh, f: Figure) {
  const v = g.vertices
  if (g.slot === '下装' && !g.skirt) {
    const src = skin.vertices
    const slices = 12,
      directions = 48
    const support = new Float32Array(directions * slices)
    const cos = Array.from({ length: directions }, (_, k) =>
      Math.cos((k * 2 * Math.PI) / directions),
    )
    const sin = Array.from({ length: directions }, (_, k) =>
      Math.sin((k * 2 * Math.PI) / directions),
    )
    for (let j = 0; j < src.length; j += S) {
      const h = src[j + 1] + 0.5
      if (h < 0.49 || h > 0.61 || (skin.armWeights?.[j / S] ?? 0) > 60) continue
      for (let k = 0; k < slices; k++) {
        const d = Math.abs(h - (0.516 + k * 0.007))
        if (d > 0.025) continue
        for (let a = 0; a < directions; a++) {
          const id = directions * k + a
          const r = src[j] * cos[a] + src[j + 2] * sin[a]
          support[id] = Math.max(support[id], r - 0.47 * d)
        }
      }
    }
    for (let j = 0; j < v.length; j += S) {
      const h = v[j + 1] + 0.5
      if (h <= 0.513) continue
      const index = Math.max(0, Math.min(slices - 1.01, (h - 0.516) / 0.007))
      const k = Math.floor(index)
      const theta = (Math.atan2(v[j + 2], v[j]) / (Math.PI * 2) + 1) * directions
      const a = Math.floor(theta),
        t = theta - a
      const radius = (k: number) =>
        support[k * directions + (a % directions)] * (1 - t) +
        support[k * directions + ((a + 1) % directions)] * t
      const r = radius(k) * (k + 1 - index) + radius(k + 1) * (index - k)
      const stretch =
        Math.max(0, (r + 0.004) / Math.max(0.05, Math.hypot(v[j], v[j + 2])) - 1) *
        smooth(h, 0.515, 0.563)
      v[j] *= 1 + stretch
      v[j + 2] *= 1 + stretch
    }
  } else if (['上衣', '外套', '连衣裙'].includes(g.slot)) {
    for (let j = 0; j < v.length; j += S) {
      const h = v[j + 1] + 0.5
      if (
        g.slot === '上衣' &&
        h > 0.485 &&
        h < 0.64 &&
        Math.abs(v[j]) < 0.124 &&
        j < (g.sleeveOffset ?? Infinity)
      ) {
        const hem = smooth(h, 0.488, 0.534) * smooth(h, 0.635, 0.56)
        v[j + 2] *= 1 + (v[j + 2] < 0 ? 0.1 : 0.045) * hem
        v[j] *= 1 + 0.025 * hem
      }
      if (g.slot === '上衣') {
        // 袖口与颈窝平滑放量，布料纹理跟随原衣片的顶点移动。
        const front = smooth(v[j + 2], 0, 0.032) * smooth(0.084 - Math.abs(v[j]), 0, 0.04)
        v[j + 1] +=
          0.005 *
          smooth(h, 0.74, 0.798) *
          smooth(0.068 - Math.abs(v[j]), 0, 0.036) *
          smooth(v[j + 2], -0.012, 0.015)
        v[j + 2] += 0.004 * front * smooth(h, 0.73, 0.782) * smooth(h, 0.836, 0.795)
        if (g.sleeveOffset && j >= g.sleeveOffset) {
          const rim = smooth(h, 0.642, 0.693) * smooth(h, 0.766, 0.714)
          const offset = v[j] - Math.sign(v[j]) * f.arm(h)
          v[j] += offset * rim * 0.11
          v[j + 2] += (v[j + 2] + 0.006) * rim * 0.17
        }
      }
      if (h < 0.738) continue
      const cap = smooth(h, 0.738, 0.814)
      const shoulder = smooth(Math.abs(v[j]), 0.027, 0.066)
      const back = smooth(v[j + 2], 0.006, -0.035)
      v[j + 1] += cap * (0.004 * shoulder + 0.005 * back)
      v[j + 2] -= 0.006 * back * cap
    }
  } else return
  for (let j = 0; j < v.length; j += S) v.fill(0, j + 3, j + 6)
  calculateNormals(v, g.indices)
}

export function studioHuman(
  body: PackedPart,
  head: PackedPart[],
  textures: Raster[],
  f: Figure,
  mode: Model,
): Human {
  if (isClay(mode)) {
    return { parts: [mannequin(body, f, false)], under: [], mannequin: mannequin(body, f, true) }
  }
  const avatar = humanMesh(head, textures, f, mode)
  const form = mannequin(body, f, false, textures[0])
  const original = avatar.parts[0]
  avatar.parts[0] = joinHands(joinHead(form, original, f.male), original, f)
  avatar.mannequin = form
  fitStudioGarment(form, avatar.under[0], f)
  return avatar
}
