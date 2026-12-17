import { shapeNape } from './nape.ts'
import { drapeHair } from './fibers.ts'
import { portraitTone, skinPalette } from './skin.ts'
import { armVolume } from './bodyBlock.ts'
import { neckCenter, neckRadius } from './neck.ts'
import { toByteArray } from 'base64-js'
import { bound, patternOf } from './fitting.ts'
import {
  calculateNormals,
  markFigureProfile,
  tailor,
  vertexFloats,
  type Mesh,
  type Figure,
  type Material,
} from './tailor.ts'
import type { Garment } from './engine'
import type { Raster } from './vision'

// 保留原来的白模标识为默认女体。白模沿用刚选中的体型，并换用无五官的光面网格。
export type Model = '女模' | '男模' | '白模' | '男性白模'
export const isClay = (mode: Model) => mode === '白模' || mode === '男性白模'
export const isMale = (mode: Model) => mode === '男模' || mode === '男性白模'
export const clayModel = (mode: Model): Model => (isMale(mode) ? '男性白模' : '白模')
export type PackedPart = [string, string]
export type Human = { parts: Mesh[]; under: Mesh[]; mannequin?: Mesh }
const names = ['人体', '眼睛', '眉毛', '睫毛', '头发']
const materials: Material[] = ['skin', 'eyes', 'brows', 'brows', 'hair']
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ramp = (y: number, a: number, b: number) => bound((y - a) / (b - a), 0, 1)
const smooth = (y: number, a: number, b: number) => {
  const t = ramp(y, a, b)
  return t * t * (3 - 2 * t)
}
const bases: Garment[] = [
  {
    id: 'base-top',
    name: '打底衫',
    slot: '上衣',
    pattern: '短袖',
    color: '白',
    price: 0,
    style: '',
    cut: '通用',
    fabric: '棉',
  },
  {
    id: 'base-bottom',
    name: '运动短裤',
    slot: '下装',
    pattern: '短裤',
    color: '深灰',
    price: 0,
    style: '',
    cut: '通用',
    fabric: '棉',
  },
]
export function figureProfile(profile: Record<string, string>, mode: Model) {
  const defaults = isMale(mode)
    ? { 身高: '178', 肩宽: '44', 胸围: '97', 腰围: '80', 臀围: '96', 内侧腿长: '82' }
    : { 身高: '168', 肩宽: '37', 胸围: '85', 腰围: '67', 臀围: '93', 内侧腿长: '79' }
  return markFigureProfile(
    Object.fromEntries(
      Object.entries(defaults).map(([name, value]) => [name, profile[name] || value]),
    ),
    profile,
    isMale(mode) ? '男模' : '女模',
  )
}

// 长发资源同时包含发网和窄丝带。后者在轮廓处只有亚像素宽，硬裁剪会闪成虚线。
// 按连通发片的短边筛选整束，细碎发丝交由高斯层绘制，不能逐三角形挖掉发网。
function hairCards(points: Float32Array, triangles: Uint16Array) {
  const roots = Uint16Array.from({ length: points.length / vertexFloats }, (_, i) => i)
  const root = (i: number): number => {
    while (i !== roots[i]) {
      roots[i] = roots[roots[i]]
      i = roots[i]
    }
    return i
  }
  const edge = (a: number, b: number) => {
    const i = a * vertexFloats,
      j = b * vertexFloats
    return (
      (points[i] - points[j]) ** 2 +
      (points[i + 1] - points[j + 1]) ** 2 +
      (points[i + 2] - points[j + 2]) ** 2
    )
  }
  const wide = new Uint8Array(roots.length)
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2]
    const group = root(a),
      left = root(b),
      right = root(c)
    roots[left] = roots[right] = group
    wide[group] |= wide[left] | wide[right]
    if (Math.min(edge(a, b), edge(b, c), edge(c, a)) > 0.0058 ** 2) wide[group] = 1
  }
  return triangles.filter((index) => !!wide[root(index)])
}

// 按短发网下缘各横截面的高度拟合发脚，头皮短绒和长短发交界共用这条弧线。
function shortHairEdge(x: number) {
  const side = Math.abs(x)
  return 0.882 + 0.0075 * smooth(side, 0.007, 0.029) + 0.008 * smooth(side, 0.032, 0.038)
}

// 少量控制点的发片仅提供几何轮廓，镜面高光沿实际梳理方向变化。
// 长发由展开图纵向求偏导，短发取偏分流向。借用发网闲置的顶点色存储切线和发尾衰减。
function combHair(points: Float32Array, triangles: Uint16Array, male: boolean) {
  const s = vertexFloats
  const slopes = new Float32Array((3 * points.length) / s)
  if (!male) {
    for (let j = 0; j < triangles.length; j += 3) {
      const a = triangles[j] * s,
        b = triangles[j + 1] * s,
        c = triangles[j + 2] * s
      const u = points[b + 9] - points[a + 9],
        v = points[c + 9] - points[a + 9]
      const sign = Math.sign(
        u * (points[c + 10] - points[a + 10]) - v * (points[b + 10] - points[a + 10]),
      )
      if (!sign) continue
      const at = (k: number) =>
        sign * (u * (points[c + k] - points[a + k]) - v * (points[b + k] - points[a + k]))
      const x = at(0),
        y = at(1),
        z = at(2)
      const d = Math.hypot(x, y, z)
      if (d < 1e-9) continue
      for (let i = j; i < j + 3; i++) {
        const k = triangles[i] * 3
        slopes[k] += x / d
        slopes[k + 1] += y / d
        slopes[k + 2] += z / d
      }
    }
  }
  for (let j = 0, k = 0; j < points.length; j += s, k += 3) {
    const x = points[j],
      y = points[j + 1] + 0.5,
      z = points[j + 2]
    let dx = slopes[k],
      dy = slopes[k + 1],
      dz = slopes[k + 2]
    if (male) {
      const lift = smooth(y, 0.925, 0.986)
      dx = lift * (0.88 + 0.25 * Math.sin(z * 138))
      dy = -1.03 + lift * (1.13 - 0.24 * Math.sin(x * 98))
      dz = 0.24 * Math.sin(57 * x) - 0.46
    }
    const norm = Math.hypot(dx, dy, dz)
    points[j + 6] = norm > 1e-6 ? dx / norm : 0
    points[j + 7] = norm > 1e-6 ? dy / norm : -1
    points[j + 8] = norm > 1e-6 ? dz / norm : 0
    points[j + 11] = male ? 0 : 1
    const edge = shortHairEdge(x)
    points[j + 12] = male
      ? smooth(z, -0.009, -0.025) * smooth(y, edge + 0.019, edge - 0.0015)
      : smooth(y, 0.81, 0.657)
  }
}

// 只在建模时沿一环邻边舒展颏下与脸侧的折角。短边权重大，避免稀疏颈部拖动细密唇线。
// 以同一次形变前的坐标计算位移，五官、耳廓和领口不参与松弛。
function softenJaw(v: Float32Array, indices: Uint16Array) {
  const step = vertexFloats
  const offsets = new Float32Array((4 * v.length) / step)
  for (let i = 0; i < indices.length; i++) {
    const id = indices[i],
      j = id * step,
      h = v[j + 1]
    if (h < 0.337 || h > 0.423) continue
    const k = indices[i % 3 === 2 ? i - 2 : i + 1] * step
    const dx = v[k] - v[j],
      dy = v[k + 1] - h,
      dz = v[k + 2] - v[j + 2]
    const weight = 1 / Math.max(0.0004, Math.sqrt(dx * dx + dy * dy + dz * dz))
    offsets[id * 4] += dx * weight
    offsets[id * 4 + 1] += dy * weight
    offsets[id * 4 + 2] += dz * weight
    offsets[id * 4 + 3] += weight
  }
  for (let j = 0, k = 0; j < v.length; j += step, k += 4) {
    const total = offsets[k + 3]
    if (!total) continue
    const x = Math.abs(v[j]),
      h = v[j + 1],
      z = v[j + 2]
    const underside =
      smooth(h, 0.337, 0.356) *
      smooth(h, 0.385, 0.372) *
      smooth(z, -0.022, 0.01) *
      smooth(z, 0.052, 0.041)
    const cheek =
      smooth(x, 0.014, 0.029) *
      smooth(z, -0.004, 0.019) *
      smooth(h, 0.359, 0.38) *
      smooth(h, 0.423, 0.409)
    const mask = Math.max(underside, cheek)
    if (!mask) continue
    const scale = Math.min(
      (0.82 * mask) / total,
      (0.00125 * mask) / Math.max(0.0001, Math.hypot(offsets[k], offsets[k + 1], offsets[k + 2])),
    )
    for (let c = 0; c < 3; c++) v[j + c] += offsets[k + c] * scale
  }
}

// 离线数据为骨骼已摆正的中性站姿。四肢、躯干按与服装相同的尺寸调整，保留头部的五官比例。
export function humanMesh(parts: PackedPart[], textures: Raster[], f: Figure, mode: Model): Human {
  const male = isMale(mode),
    white = isClay(mode)
  // 以原始角膜与上下睑缘的交线为基准，两个头型的睁眼高度略有不同。
  const eyeHeight = male ? 0.93318 : 0.93402
  const pupil = male ? 0.01904 : 0.01926
  const skinRadius = male ? 1 : 0.91
  const volumeAt = armVolume(f)
  const paintSkin = white ? undefined : skinPalette(portraitTone(textures[0], male), male)
  const models = parts.map(([encoded, faces], part): Mesh => {
    const bytes = toByteArray(encoded),
      v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const vertices = new Float32Array((bytes.length / 14) * vertexFloats)
    const armWeights = part === 0 ? new Uint8Array(bytes.length / 14) : undefined
    const idx = toByteArray(faces)
    let indices = new Uint16Array(idx.buffer, idx.byteOffset, idx.byteLength / 2)
    for (let k = 0, j = 0; k < bytes.length; k += 14, j += vertexFloats) {
      const x = v.getInt16(k, true) / 29000,
        y = v.getInt16(k + 2, true) / 29000,
        z = v.getInt16(k + 4, true) / 29000
      const u = v.getUint16(k + 6, true) / 65535,
        t = v.getUint16(k + 8, true) / 65535
      // 腋窝内侧的骨骼权重变化很快。上臂与胸廓按横向距离分配位移，保留原始权重给手肘。
      const arm = mix(
          v.getUint8(k + 10) / 255,
          smooth(Math.abs(x), 0.06, 0.119),
          smooth(y, 0.713, 0.745) * smooth(y, 0.793, 0.767),
        ),
        sign = x < 0 ? -1 : 1
      if (armWeights) armWeights[k / 14] = v.getUint8(k + 10)
      let px = x,
        py = y,
        pz = z
      if (y > 0.85 || part > 0) {
        const factor = male ? 0.96 : 0.95
        px = x * factor
        py = 0.85 + (y - 0.85) * factor
        pz = z * factor
      } else {
        const shift = ramp(y, 0, 0.45) * ramp(y, 0.58, 0.45) * (f.crotch - 0.46)
        const anchor = mix(0.165, 0.106, ramp(y, 0.479, 0.79))
        const ax = sign * f.arm(y) + (x - sign * anchor) * skinRadius
        const az = z * skinRadius
        const weight = ramp(y, 0.855, 0.793)
        px = mix(x * mix(0.95, f.sh / (male ? 0.122 : 0.107), weight), ax, arm)
        pz = mix(z * mix(0.95, 0.87, weight), az, arm)
        if (arm > 0 && y > 0.474 && y < 0.8) {
          // 沿原始桡尺骨和肱骨的截面中心增厚。臂围只改变半径，不把掌指、袖口拉离腕骨。
          const fore = smooth(y, 0.636, 0.479)
          const axis = mix(male ? -0.003 : -0.01, 0.013, fore) + 0.005 * smooth(y, 0.642, 0.745)
          const growth = volumeAt(y) * arm
          const outside = (x * sign - anchor) * skinRadius
          const center = 0.001 + 0.003 * smooth(y, 0.708, 0.776)
          px += sign * (outside - center) * growth
          pz += (az - axis) * growth
        }
        if (arm > 0 && y > 0.559 && y < 0.786) {
          // 基础骨架保留三角肌到肱二头肌的轮廓，不重复施加体型增量。
          const upperArm = smooth(y, 0.559, 0.69) * smooth(y, 0.786, 0.736) * arm
          const volume = upperArm * (male ? -0.057 : -0.006)
          px += (ax - sign * f.arm(y)) * volume
          pz += (az + 0.006) * volume
        }
        if (arm > 0 && y > 0.497 && y < 0.704) {
          // 沿桡尺骨轴收小肘围，保留肘下的肌腹和腕骨、掌指的原始形状。
          const taper = smooth(y, 0.497, 0.584) * smooth(y, 0.704, 0.631) * arm
          const volume = taper * (male ? -0.106 : -0.074)
          const axis = (male ? -0.003 : -0.009) + 0.019 * smooth(y, 0.637, 0.464)
          px += (ax - sign * f.arm(y)) * volume
          pz += (az - axis) * volume * 0.71
          // 伸侧留出肘尖，前侧肘窝略内收。两处跟随原来的腕肘轴。
          const fold = Math.exp(-(((y - 0.631 - sign * (x - sign * anchor) * 0.13) / 0.009) ** 2))
          pz -= arm * fold * (0.00096 + 0.00042 * smooth(az, axis, axis + 0.012))
        }
        if (y < 0.425 && arm < 0.1) {
          const leg = 0.065 - 0.014 * ramp(y, 0.04, 0.464)
          px = f.leg(y) * sign + (x - leg * sign) * bound(f.hip / 0.102, 0.84, 1.1)
          py = y + shift
          pz = z * 0.9
        }
      }
      // 下巴与后颈高度相近，仅下移肩颈，避免下颌也被衣领牵拉。
      if (!part && y > 0.735 && y < 0.874) {
        const neck =
          smooth(y, 0.874, 0.826) * (1 - smooth(z, 0.026, 0.046) * smooth(y, 0.84, 0.859))
        py -= 0.023 * smooth(y, 0.735, 0.805) * neck
        // 肩背压入衣片下方，临近领口的部分交由统一截面接管。
        pz *= 1 - 0.16 * smooth(y, 0.873, 0.838) * smooth(pz, 0, -0.026)
        px *= 1 - 0.12 * smooth(y, 0.784, 0.816) * smooth(y, 0.87, 0.84)
      }
      if (part === 2) {
        py += male ? 0.002 : 0.0036
        pz += 0.0014
      }
      // 眉弓从眼眶中段抬起，左右眉峰略有高差，同时移动皮肤和眉片。
      if (part < 4 && y > eyeHeight + 0.005 && y < 0.969) {
        const arch = Math.exp(-(((Math.abs(x) - 0.021) / 0.012) ** 2))
        const ridge =
          smooth(y, eyeHeight + 0.005, eyeHeight + 0.014) *
          smooth(y, 0.969, 0.951) *
          smooth(z, 0.026, 0.046)
        py += ridge * arch * ((male ? 0.0017 : 0.00114) - sign * 0.00031)
        pz += 0.00062 * ridge * arch
      }
      if (part < 4 && y > 0.919 && y < 0.949) {
        // 眼眶、睫毛与眼球一起微调，眼尾稍抬，保留内眼角的自然弧度。
        const eye =
          smooth(Math.abs(Math.abs(x) - pupil), 0.014, 0.006) *
          smooth(Math.abs(y - eyeHeight), 0.014, 0.005) *
          smooth(z, 0.034, 0.05)
        // 上睑轻覆虹膜，外眼角的弧线向太阳穴舒展。角膜和睫毛沿同一曲面移动。
        const arch = smooth(Math.abs(Math.abs(x) - pupil), 0.008, 0.002)
        const lid = smooth(y - eyeHeight, -0.002, 0.003)
        const corner = smooth(Math.abs(x) - pupil, 0.001, 0.008)
        py +=
          eye *
          ((y - eyeHeight) * (male ? 0.112 : 0.097) +
            (Math.abs(x) - pupil) * 0.024 +
            arch * lid * ((male ? 0.00026 : 0.00011) + sign * 0.0001) +
            corner * 0.00024)
        px += sign * eye * ((Math.abs(x) - pupil) * 0.042 + corner * 0.0003)
      }
      // 全部附件共用相同的头部中心。转头在站姿阶段统一处理，避免再将后脑、发丝拉向不同方向。
      pz -= 0.0055 * smooth(y, 0.791, 0.861)
      if (!part && py > 0.794 && py < 0.883) {
        const center = neckCenter(male)
        const distance = Math.hypot(px, pz - center)
        if (distance > 0.001) {
          const forward = (pz - center) / distance
          // 前方提早释放下颌，后方延伸至枕骨下方。保留原网格的细微起伏。
          const jaw = smooth(pz, 0.014, 0.041)
          const release = mix(0.882, 0.861, jaw)
          const region = smooth(py, 0.794, 0.817) * smooth(py, release, 0.844)
          // 颈根往外是逐渐摊开的斜方肌，肩背顶点不能全部吸到颈部椭圆上。
          const mask = mix(
            smooth(distance, 0.078, 0.032),
            smooth(distance, 0.105, 0.067),
            smooth(py, 0.821, 0.842),
          )
          const amount = 0.93 * region * mask
          const r = mix(distance, neckRadius(py, forward, male), amount)
          px *= r / distance
          pz = center + forward * r
        }
      }
      // 后肩随肩胛向手臂过渡，避免肩胛外缘突过薄款衣服的后袖窿。
      if (!part && py > 0.752 && py < 0.845 && pz < 0) {
        const scapula =
          smooth(Math.abs(px), 0.03, 0.065) *
          smooth(Math.abs(px), 0.122, 0.086) *
          smooth(-pz, 0.009, 0.033) *
          Math.exp(-(((py - 0.798) / 0.022) ** 2))
        pz += 0.0058 * scapula
        py -= 0.0026 * scapula
        // 锁骨外端向后肩自然落下，防止局部峰值从圆领背面穿出。
        const shoulder =
          smooth(Math.abs(px), 0.038, 0.061) *
          smooth(-pz, 0.002, 0.019) *
          Math.exp(-(((py - 0.815) / 0.02) ** 2))
        py -= 0.0047 * shoulder
        pz += 0.0022 * shoulder
      }
      // 男模后脑到颈根之间留出平滑凹弧，肩线、领圈和耳后保持原位。
      if ((!part || part === 4) && male && py > 0.839 && py < 0.911 && pz < -0.013) {
        const nape = smooth(py, 0.839, 0.869) * smooth(py, 0.911, 0.877)
        pz += 0.0068 * nape * smooth(-pz, 0.013, 0.036)
      }
      if (part === 4 && male) {
        // 额角沿弧线向鬓角收薄，压低短发的齐平剪切边。
        const temple =
          smooth(Math.abs(px), 0.031, 0.049) * smooth(py, 0.962, 0.928) * smooth(pz, -0.025, 0.018)
        px *= 1 - 0.055 * temple
        py += (0.0023 + 0.0014 * Math.sin(423 * pz + 308 * px)) * temple
        const fringe = smooth(z, 0.035, 0.062) * smooth(y, 0.987, 0.947)
        py += fringe * (0.0074 + 0.0039 * Math.sin(95 * x))
        const sweep = smooth(y, 0.929, 0.99) * smooth(z, -0.03, 0.025)
        py += sweep * (0.0024 * Math.sin(85 * x + 0.88) + 0.0014 * Math.cos(153 * z - 43 * x))
        px += 0.003 * fringe + sweep * 0.0028
        pz += 0.0026 * fringe
        // 额前的短发向斜分方向抬起，露出连续的发际弧，额角仍由短发束覆盖。
        const arc = 0.954 + 0.0036 * Math.sin(126 * px) - 0.012 * smooth(Math.abs(px), 0.017, 0.036)
        py += 0.85 * Math.max(0, arc - py) * smooth(pz, 0.039, 0.053)
        // 贴近后颈的短发逐渐收薄，发脚沿耳后向上，保留少量不规则的绒边。
        const nape = smooth(py, 0.907, 0.881) * smooth(pz, -0.011, -0.031)
        py += nape * (0.0012 * Math.sin(px * 326) + 0.00052 * Math.cos(px * 504))
        pz += nape * (0.0019 + 0.0035 * smooth(py, 0.889, 0.87))
        // 鬓角贴向耳前，发片的前后两端收短，中心留下自然的尖端。
        const sideburn =
          smooth(Math.abs(px), 0.033, 0.04) * smooth(py, 0.937, 0.911) * smooth(pz, 0.001, 0.013)
        px -= sign * sideburn * 0.0023
        py += sideburn * (0.0016 + 0.0031 * smooth(Math.abs(pz - 0.016), 0.001, 0.012))
      } else if (part === 4) {
        // 发网从太阳穴延伸到肩后，宽度和纵深连续变化，长发不跟随下颌的缩放。
        const end = ramp(y, 0.849, 0.55),
          fall = smooth(y, 0.902, 0.754)
        py += 0.049 * end + 0.005 * Math.sin(73 * x) * fall + 0.022 * Math.abs(x / 0.078) * end
        const temple = smooth(Math.abs(x), 0.021, 0.064) * smooth(y, 0.979, 0.893)
        px *= 1.02 - 0.248 * smooth(y, 0.977, 0.863) - 0.087 * end ** 2
        pz += 0.009 * temple * smooth(y, 0.839, 0.897)
        // 额头与发根原本接近共面，抬起发根并顺着分缝增加一侧蓬松度。
        const crown = smooth(y, 0.942, 0.984)
        const parting = smooth(Math.abs(x - 0.003), 0, 0.025)
        py += crown * (0.0019 * parting - 0.0008 * Math.sin(180 * x))
        px += 0.0016 * crown
        pz += 0.0029 * smooth(y, 0.931, 0.968) * smooth(z, 0.02, 0.051)
        // 颈后发网随肩胛外沿贴背。保留层间厚度，平顺跨过原发网的领口急弯。
        const drape = smooth(py, 0.909, 0.827)
        const outer = smooth(pz, -0.026, -0.067)
        const backDepth = 0.062 + 0.027 * smooth(py, 0.882, 0.76) - 0.016 * smooth(py, 0.741, 0.636)
        const restDepth = 0.08 - 0.01 * Math.cos((py - 0.749) * 48)
        const layer = (z + restDepth) * 0.62
        pz = mix(pz, -backDepth + layer, drape * outer)
        // 耳前向后梳起，分开鬓角与脸颊的轮廓。
        const tuck =
          smooth(Math.abs(x), 0.023, 0.052) * smooth(y, 0.961, 0.921) * smooth(y, 0.86, 0.896)
        pz -= (x < 0 ? 0.007 : 0.013) * tuck * smooth(z, -0.018, 0.032)
        // 发片沿耳廓上缘绕行，耳朵的前缘与耳垂留在发束外面。
        const behindEar = Math.exp(
          -(((py - 0.918) / (py > 0.918 ? 0.018 : 0.026)) ** 2 + (pz / 0.016) ** 2),
        )
        px += sign * (0.0017 * tuck - 0.017 * behindEar * smooth(Math.abs(x), 0.015, 0.044))
        // 前额两侧的发束绕耳垂向后弯曲，发梢保留与面颊的间隙。
        const wisps =
          smooth(py, 0.942, 0.882) * smooth(py, 0.827, 0.884) * smooth(pz, -0.044, 0.002)
        px += sign * wisps * 0.0013
        pz -= wisps * (x < 0 ? 0.0044 : 0.0067)
        // 从发根到发梢逐步减薄，左右摆幅与发束偏向相关联，减少背光下整排的水平折痕。
        const tip = smooth(py, 0.729, 0.601)
        const wave = 39 * py + 43 * x + 0.93 * Math.sin(125 * x)
        const movement = smooth(py, 0.927, 0.783)
        px *= 1 - 0.109 * fall - 0.255 * tip
        px += movement * (0.0045 * Math.sin(wave) + 0.0024 * Math.sin(py * 68 - x * 28))
        pz += movement * (0.0028 * Math.cos(x * 133 - py * 34) + 0.0029 * Math.sin(wave))
        py += tip * (0.037 + 0.0105 * Math.sin(193 * x) + 0.009 * smooth(pz, -0.052, -0.085))
        pz = mix(pz, -0.069 + 0.003 * Math.sin(152 * x), 0.53 * tip)
        pz = 0.001 * drapeHair(px * 1000, py * 1000, pz * 1000)
      }
      // 将发片顶部的尖角贴回颅顶弧面，前后额的分缝仍使用原发网。
      if (part === 4 && py > 0.971) {
        const parting = male ? 0.012 : -0.004
        const split = smooth(Math.abs(px - parting), 0.014, 0.001) * smooth(pz, -0.025, 0.042)
        const dome =
          (male ? 1.002 : 0.998) -
          10.1 * px * px -
          6.7 * pz * pz -
          0.0012 * split +
          0.00082 * Math.cos(px * 103 + pz * 79)
        py = mix(py, dome, 0.85 * smooth(py, 0.971, 0.989))
      }
      if (part === 0 && y > 0.845) {
        const ear =
          smooth(Math.abs(x), 0.042, 0.051) * smooth(y, 0.895, 0.914) * smooth(y, 0.95, 0.934)
        px += sign * ear * (male ? 0.0003 : 0.00125)
        // 耳垂底部由颊侧向外缘收圆，缓和耳廓下方的水平折角。
        const lobe =
          smooth(py, 0.919, 0.905) *
          smooth(py, 0.895, 0.903) *
          smooth(pz, 0.013, 0.004) *
          smooth(Math.abs(px), 0.034, 0.042)
        const outerEar = smooth(Math.abs(px), 0.041, 0.049)
        py += lobe * (0.0033 * outerEar - 0.0015)
        px -= sign * lobe * (male ? 0.0023 : 0.0014)
        const jaw = smooth(y, 0.932, 0.891) * smooth(y, 0.851, 0.875) * smooth(z, -0.01, 0.025)
        // 下颌角向耳下抬升，颏部向中线收窄。留出唇周区域，避免整张脸一起缩放。
        const angle = smooth(Math.abs(x), 0.012, 0.034) * smooth(z, -0.015, 0.021)
        const mandible = smooth(y, 0.867, 0.887) * smooth(y, 0.925, 0.894) * angle
        px *= 1 + jaw * (male ? -0.041 : -0.042) - (male ? 0.045 : 0.031) * mandible
        py += (male ? 0.004 : 0.0041) * mandible
        // 从耳下向颏部形成连续弧线，避免侧看的下颌底缘与地面平行。
        const lowerJaw = smooth(y, 0.85, 0.867) * smooth(y, 0.892, 0.873) * smooth(z, -0.019, 0.021)
        py += 0.0033 * lowerJaw * smooth(z, 0.053, 0.019)
        px *= 1 - (male ? 0.035 : 0.085) * lowerJaw
        pz -= 0.0013 * mandible
        const chin = smooth(y, 0.898, 0.864) * smooth(z, 0.012, 0.046)
        py += (male ? 0.001 : 0.00062) * chin
        // 颏前点适当向前，保留下唇下方的浅凹，减少侧面嘴唇突出的感觉。
        // 正面下巴由两侧向正中逐渐降低，侧面保持颏唇沟的深度。
        py += (male ? 0.0017 : 0.0024) * chin * smooth(Math.abs(x), 0.006, 0.022)
        const chinTip = Math.exp(-(((y - (male ? 0.873 : 0.877)) / 0.0096) ** 2 + (x / 0.014) ** 2))
        pz += (male ? 0.00136 : 0.00141) * chinTip * smooth(z, 0.032, 0.053) - 0.00165 * chin
        const bridge = Math.exp(-(((y - 0.9105) / 0.0095) ** 2 + (x / 0.0095) ** 2))
        pz -= (male ? 0.0013 : 0.0022) * bridge * smooth(z, 0.052, 0.068)
        const lips = Math.exp(-(((y - 0.894) / 0.011) ** 2 + (x / 0.017) ** 2))
        const smile =
          Math.exp(-(((Math.abs(x) - 0.015) / 0.0066) ** 2 + ((y - 0.894) / 0.011) ** 2)) *
          ramp(z, 0.02, 0.043)
        // 嘴角的轻微牵拉延伸至颧肌，让微笑在侧视角仍有体积。
        const cheek =
          Math.exp(-(((Math.abs(x) - 0.023) / 0.012) ** 2 + ((y - 0.917) / 0.013) ** 2)) *
          smooth(z, 0.024, 0.047)
        const cheekLift = male ? 0.00079 : 0.00108
        const midCheek =
          Math.exp(-(((Math.abs(x) - 0.027) / 0.011) ** 2 + ((y - 0.902) / 0.015) ** 2)) *
          smooth(z, 0.013, 0.038)
        pz += cheekLift * cheek + 0.00087 * midCheek - 0.00052 * smile
        py += ((male ? 0.00064 : -0.0017) + 0.00016 * sign) * smile + cheekLift * 0.57 * cheek
        px += sign * (0.00054 * smile + 0.00035 * cheek + 0.00062 * midCheek)
        px *= 1 - (male ? 0.01 : 0.042) * lips * smooth(z, 0.025, 0.045)
        pz -= (male ? 0.00402 : 0.00372) * lips * smooth(z, 0.041, 0.063)
        // 鼻翼、唇峰与唇沟保留各自的起伏，侧光从面中转向脸颊时不过度平滑。
        if (z > 0.038 && y > 0.875 && y < 0.921) {
          const relief = (a: number, b: number, w: number, d: number) =>
            Math.exp(-(((Math.abs(x) - a) / w) ** 2 + ((y - b) / d) ** 2))
          const lip = male ? 0.8896 : 0.8923
          const wing = relief(0.0071, 0.906, 0.0032, 0.0037)
          const peak = relief(0.0032, lip + 0.0036, 0.0026, 0.0027)
          const lower = relief(0, lip - 0.0037, 0.008, 0.0026)
          const groove = relief(0, lip, 0.01, 0.0017)
          pz +=
            smooth(z, 0.038, 0.051) *
            (0.00055 * wing + 0.00027 * peak - 0.00042 * lower - 0.00016 * groove)
        }
      }
      if (part === 0 && py > 0.84 && py < 0.881) {
        // 喉前到颏底形成连续的颏颈角，颏尖、下唇和领口保持原位。
        const underChin =
          smooth(py, 0.84, 0.864) *
          smooth(py, 0.881, 0.872) *
          smooth(pz, 0.004, 0.019) *
          smooth(pz, 0.047, 0.019) *
          smooth(Math.abs(px), 0.033, 0.011)
        py -= (male ? 0.0041 : 0.0059) * underChin
        pz += (male ? 0.00165 : 0.00225) * underChin
      }
      vertices[j] = px
      vertices[j + 1] = py - 0.5
      vertices[j + 2] = pz
      for (let c = 0; c < 3; c++) vertices[j + 6 + c] = white ? 0.93 : bytes[k + 11 + c] / 255
      if (part === 0) paintSkin?.(vertices, j + 6, arm, y)
      if (!white && part === 0 && arm > 0.95 && y < 0.47) {
        // 在原有手部肤色上保留指节和指腹处较暖的血色。
        const knuckle = Math.exp(-(((y - 0.436) / 0.009) ** 2))
        const warmth = 0.58 * knuckle + smooth(y, 0.415, 0.396)
        vertices[j + 6] *= 1 + 0.034 * warmth
        vertices[j + 7] *= 1 - 0.027 * warmth
        vertices[j + 8] *= 1 - 0.013 * warmth
      }
      vertices[j + 9] = u
      vertices[j + 10] = t
      if (part === 1) {
        // 左右角膜使用同一坐标方向，避免反射灯位在两只眼里镜像。
        const offset = px / (male ? 0.96 : 0.95) - sign * pupil
        // 瞳心锚点按实际眼裂校正。两眼向鼻侧略微会聚，光点仍独立跟随灯位。
        vertices[j + 9] = 0.291 + (offset + sign * (male ? 0.0001 : 0.0004)) * 31
        vertices[j + 10] = 0.709 - (y - eyeHeight + (male ? 0.00019 : 0.00028)) * 33.2
      }
      vertices[j + 11] = white ? 0 : part === 0 ? 0 : 1
      if (part === 1 && !white) vertices[j + 11] = x > 0 ? 1 : 0
      // 人像图集中已有真实眉毛，眉片只补足外缘；睫毛单独保留较深的根部。
      if (part === 2) vertices[j + 11] = male ? 0.08 : 0.29
      if (part === 0 && !white && y > 0.89 && y < 0.95) {
        const ear = smooth(Math.abs(x), 0.04, 0.05) * smooth(z, 0.022, 0.006)
        vertices[j + 6] *= 1 - 0.013 * ear
        vertices[j + 7] *= 1 + 0.012 * ear
        vertices[j + 8] *= 1 + 0.039 * ear
      }
      if (part === 0 && !white && y > 0.85) {
        // 相机无关的面部纹理坐标。在源头型上按眼、鼻、唇和下巴标定，侧颊逐步过渡到原皮肤。
        const eye = eyeHeight,
          nose = 0.906,
          lip = male ? 0.8896 : 0.8923
        const ey = male ? 414 : 444,
          ny = male ? 604 : 627,
          ly = male ? 711 : 718
        const row =
          y > eye
            ? ey - (y - eye) * 7200
            : y > nose
            ? mix(ey, ny, ramp(y, eye, nose))
            : y > lip
            ? mix(ny, ly, ramp(y, nose, lip))
            : ly + (lip - y) * 6950
        // 上下睑附近压缩人像中原有的虹膜，让视线完全由立体眼球负责。
        const aroundEye =
          smooth(Math.abs(Math.abs(x) - pupil), 0.014, 0.004) *
          smooth(Math.abs(y - eye), 0.011, 0.004)
        const lowerLid = male ? 4.2 * smooth(eye - y, 0, 0.0016) : 0
        const lidShift = aroundEye * ((eye - y) * (male ? 3220 : 3110) + lowerLid)
        const mid = male ? 1155 : 391
        // 颧骨到耳前的曲面转离镜头，逐渐收窄横向取样，避免映入耳朵和背景。
        const scale = mix(male ? 6860 : 6570, male ? 6750 : 6550, aroundEye)
        // 逐行约束两侧的取样半宽，绕开图集中下颌外缘的灰背景和原有的颈部阴影。
        // 在限宽之前保留眼尾和嘴角的原始比例，超过后平滑压缩颊侧的纹理。
        const jaw = smooth(row, 0.6 * 1024, 0.78 * 1024)
        const halfWidth = mix(241, male ? 198 : 166, jaw)
        const distance = Math.abs(x) * scale
        const edge = halfWidth - 51
        const sample = distance <= edge ? distance : edge + 51 * Math.tanh((distance - edge) / 51)
        const col = mid + sign * sample
        vertices[j + 9] = bound(col / 1536, 0.001, 0.999)
        vertices[j + 10] = bound((row + lidShift) / 1024, 0.001, 0.999)
        vertices[j + 11] =
          smooth(z, 0.014, 0.053) *
          smooth(Math.abs(x), 0.046, 0.033) *
          smooth(y, male ? 0.86 : 0.865, 0.878) *
          smooth(y, 0.984, 0.965)
        // 遮罩贴在头皮三维表面，为发网透明边缘和耳后留出同色的短绒过渡。
        const hairline =
          (male ? 0.966 : 0.973) -
          0.016 * smooth(Math.abs(x), 0.007, 0.042) -
          0.018 * smooth(z, 0.042, -0.014) +
          0.001 * Math.sin(905 * x)
        // 后发际沿两侧耳后抬升，色泽从发根过渡到颈部，背面不留下整齐的黑边。
        const napeLine =
          0.875 + 0.014 * smooth(Math.abs(px), 0.008, 0.034) + 0.0014 * Math.sin(px * 398)
        const nape = male
          ? smooth(pz, -0.01, -0.023) *
            smooth(Math.abs(px), 0.038, 0.03) *
            smooth(py, shortHairEdge(px) - 0.009, shortHairEdge(px) + 0.009)
          : smooth(pz, -0.016, -0.033) * smooth(py, napeLine - 0.007, napeLine + 0.013)
        const roots = Math.max(
          (male ? 0.79 : 0.42) * nape,
          smooth(y, hairline - 0.0055, hairline + 0.006) * smooth(Math.abs(x), 0.048, 0.043),
        )
        vertices[j + 11] *= 1 - roots
        for (let c = 0; c < 3; c++) {
          const channel = j + 6 + c
          vertices[channel] = mix(vertices[channel], (male ? 0.125 : 0.159) - 0.024 * c, roots)
        }
      }
      vertices[j + 12] =
        part === 0
          ? 1 - 0.037 * Math.exp(-((y - 0.86) ** 2) / 0.00036) * smooth(z, 0.046, 0.022)
          : 1
      if (!white && part === 0 && y > 0.803 && y < 0.878) {
        const throat =
          smooth(z, -0.013, 0.009) *
          smooth(z, 0.04, 0.017) *
          smooth(y, 0.803, 0.833) *
          smooth(y, 0.878, 0.86)
        // 胸锁乳突肌从耳下延伸至锁骨，强调肌腱两侧的明暗和下颌遮蔽。
        const tendon = Math.abs(x) - (0.009 + 0.32 * (y - 0.828))
        const ridge = Math.exp(-((tendon / 0.005) ** 2))
        const valley = Math.exp(-(((tendon - 0.009) / 0.006) ** 2))
        vertices[j + 12] *= 1 + throat * (male ? 0.76 : 1) * (0.039 * ridge - 0.034 * valley)
      }
    }
    if (part === 4) {
      if (!male) indices = hairCards(vertices, indices)
      combHair(vertices, indices, male)
    }
    if (part === 0) {
      softenJaw(vertices, indices)
      shapeNape(vertices, indices, male)
    }
    calculateNormals(vertices, indices)
    return {
      slot: names[part],
      armWeights,
      shortHair: part === 4 && male,
      vertices,
      indices,
      texture: textures[part],
      material: white ? 'clay' : materials[part],
    }
  })
  const under = bases.map((g) => tailor(f, g))
  return { parts: models, under }
}

// 相同遮挡组合复用同一个网格引用，切换相同袖长的衣服时无需重传面部纹理。
const coveredBodies = new WeakMap<Human, Map<number, Mesh>>()

// 只隐藏被衣物完全包裹的面，防止换成短袖、半裙后手臂或腿部缺失。
export function wearing(model: Human, look: Garment[]): Mesh[] {
  const slot = (name: string) => look.find((g) => g.slot === name)
  const dress = slot('连衣裙')
  const top = dress || slot('上衣'),
    bottom = dress || slot('下装')
  const long = !!slot('外套') || !!(top && patternOf(top).startsWith('长袖'))
  const sleeves = long || !top || !patternOf(top).includes('无袖')
  const shoes = slot('鞋履')
  const pants = !!bottom && ['长裤', '阔腿裤'].includes(patternOf(bottom))
  // 圆领短袖完全盖住腋下至锁骨下方的胸片。保留敞领、无袖和裙装的原始遮挡范围。
  const coveredChest =
    !top ||
    (top.slot === '上衣' && patternOf(top).startsWith('短袖') && !/衬衫|开衫/.test(top.name))
  // 针织、方领裙的腋窝处由衣片覆盖。领口处保留身体截面，避免空洞。
  const coveredArmhole = sleeves && !!top && !/衬衫/.test(top.name)
  const [skin, ...other] = model.parts
  const plain = skin.material === 'clay' ? model.mannequin : undefined
  if (plain && !look.length) return [plain]
  const relaxed = plain && !top && !long && !slot('包袋')
  const flags =
    (long ? 1 : 0) |
    (sleeves ? 2 : 0) |
    (pants ? 4 : 0) |
    (shoes ? 8 : 0) |
    (coveredChest ? 16 : 0) |
    (coveredArmhole ? 32 : 0) |
    (top ? 64 : 0) |
    (bottom ? 128 : 0) |
    (relaxed ? 256 : 0)
  const bodies = coveredBodies.get(model) ?? new Map<number, Mesh>()
  let visibleBody = bodies.get(flags)
  if (!visibleBody) {
    const points = skin.vertices
    const hide = (id: number) => {
      const j = id * vertexFloats,
        y = points[j + 1] + 0.5,
        x = Math.abs(points[j])
      if (model.mannequin) {
        const torso = (skin.armWeights?.[id] ?? 0) < 28
        const upperLimit = points[j + 2] < 0 ? 0.765 : 0.718
        if (torso && (top || !plain) && y > 0.565 && y < upperLimit) return true
        if (torso && (bottom || !plain) && y > (pants ? 0.135 : 0.34) && y < 0.565) return true
        if (shoes && y < 0.056) return true
        if (plain && !top && !long && y > 0.37) return false
      }
      if (y < 0.37) return (!!shoes && y < 0.046) || (pants && y > 0.092)
      if (y > 0.825) return false
      if (coveredArmhole && y > 0.709 && y < 0.768 && x > 0.038 && points[j + 2] > 0.01) return true
      if (coveredChest && (!plain || top) && y > 0.705 && y < (x > 0.043 ? 0.8 : 0.778) && points[j + 2] > 0)
        return true
      if (sleeves && y > (long ? 0.495 : 0.705) && x > 0.055) return true
      return false
    }
    const kept: number[] = []
    for (let i = 0; i < skin.indices.length; i += 3) {
      const a = skin.indices[i],
        b = skin.indices[i + 1],
        c = skin.indices[i + 2]
      if (!hide(a) || !hide(b) || !hide(c)) kept.push(a, b, c)
    }
    visibleBody = { ...skin, indices: Uint16Array.from(kept) }
    if (relaxed) visibleBody.restUpper = plain.vertices
    bodies.set(flags, visibleBody)
    coveredBodies.set(model, bodies)
  }
  const visible = [visibleBody, ...other]
  if (!top && !plain) visible.push(model.under[0])
  if (!bottom && !plain) visible.push(model.under[1])
  return visible
}
