import {
  calculateNormals,
  joinBackSeams,
  vertexFloats as S,
  type Mesh,
  type Figure,
} from './tailor.ts'
import type { Cloud } from './splats.ts'
import { forearmBuild } from './bodyBlock.ts'

type Point = [number, number, number]
const bell = (d: number, w: number) => Math.exp((-d * d) / (w * w))
const ramp = (x: number, a: number, b: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 重心落到后脚一侧，胸椎在骨盆上方轻微回正。鞋底坐标不参与侧移。
const balance = (h: number) => -0.011 * ramp(h, 0.088, 0.448) + 0.009 * ramp(h, 0.59, 0.821)

// 以颈根为中心转头，眼睑、眼球和发束共用同一变换，发梢跟随肩背。
export function poseUpperBody(x: number, h: number, z: number, person = true): Point {
  const neck = ramp(h, 0.817, 0.883)
  const chest = bell(h - 0.789, 0.113) * (1 - neck)
  const hip = bell(h - 0.51, 0.155) * (1 - neck)
  // 肩胛带与骨盆反向旋转，胸前的门襟仍靠近上身中线。
  const yaw = 0.031 * chest - 0.022 * hip - 0.044 * neck
  const roll = -0.058 * chest + 0.047 * hip + 0.025 * neck
  let width = 1 - 0.062 * chest * ramp(Math.abs(x), 0.025, 0.105)
  // 衣领接触处保持原截面，从颈根到耳下逐渐分配点头角和高度变化。
  // 头颅围绕两耳之间的支点等比放大，头顶基本不动，下颌自然靠近锁骨。
  if (person && h > 0.841) {
    const flex = h >= 0.883 ? 1 : (bend(h - 0.847, 0.006) - bend(h - 0.877, 0.006)) / 0.03
    const pitch = 0.05 * flex
    const c = Math.cos(pitch)
    const s = Math.sin(pitch)
    const size = 1 + 0.042 * flex
    const y = h - 0.92
    const front = z + 0.008
    // 喉结和颈侧肌肉已在截面生成。屈颈时仅处理点头，不再次挤压后颈。
    width *= size
    h = 0.92 + size * (c * y - s * front) - 0.0055 * flex
    z = -0.008 + size * (s * y + c * front) - 0.0006 * flex
  }
  const X = x * width
  const turn = X * Math.cos(yaw) + z * Math.sin(yaw)
  const depth = z * Math.cos(yaw) - X * Math.sin(yaw)
  // 衣片与肩部一起承托颈根，中间保留颈窝，两侧抬起后自然过渡至肩峰。
  const slope = ramp(Math.abs(x), 0.016, 0.064) * ramp(Math.abs(x), 0.16, 0.078)
  const trap = 0.0037 * slope * bell(h - 0.816, 0.038) * ramp(h, 0.874, 0.84)
  const drop = 0.007 * chest * ramp(Math.abs(x), 0.029, 0.127) - trap
  return [
    turn * Math.cos(roll) +
      neck * (h - 0.85) * Math.sin(roll) -
      0.007 * hip -
      0.0068 * chest -
      0.002 * neck +
      balance(h),
    h + neck * ((h - 0.85) * (Math.cos(roll) - 1) - 0.0081) - turn * Math.sin(roll) - drop,
    depth - 0.002 * neck + 0.002 * chest - 0.004 * hip,
  ]
}

// 用与两段直线相切的二次弧过渡，让颈椎、肘窝、腕骨的弯折方向连续。
function bend(distance: number, width: number) {
  if (distance <= -width) return 0
  if (distance >= width) return distance
  return (distance + width) ** 2 / (4 * width)
}

// 前臂沿肩、肘、腕三处定位。支撑腿一侧向前屈肘，另一侧保留微屈，避免两只手镜像垂在身旁。
function armPose(
  sign: number,
  figure: Figure | undefined,
  coat: boolean,
  grip: boolean,
  skirt: boolean,
) {
  const reach = figure?.reach ?? 0.161
  const room = figure ? Math.max(0, figure.reach - figure.hip - 0.059) : 0
  const width = reach - room * 0.62
  // 普通袖口落在髋骨外侧、肘尖下方。厚外套、蓬松裙摆和提包另留活动量。
  const ease =
    sign < 0 ? (coat ? -0.022 : skirt ? -0.024 : -0.036) : coat ? 0.001 : skirt ? -0.018 : -0.033
  // 胸廓向承重腿一侧偏移，自然下垂的肘、腕也跟随重心。外套和提包继续使用独立余量。
  const relaxed = !coat && !grip
  // 臂围增厚后给屈肘侧多留一点衣摆余量。袖管和持包手共用同一组腕肘锚点。
  const extra = figure ? Math.max(0, forearmBuild(figure)) * (sign < 0 ? 0.027 : 0.013) : 0
  const wristX =
    sign * (width + 0.68 * extra + (grip ? (coat ? 0.01 : -0.006) : ease)) +
    balance(0.477) -
    (relaxed ? (sign < 0 ? 0.006 : 0.0007) : 0)
  const wristZ = sign < 0 ? (coat ? 0.08 : skirt ? 0.064 : 0.037) : grip ? 0.062 : 0.003
  const elbow = figure?.arm(0.636) ?? reach - 0.03
  const clearance = Math.max(0, (figure?.wa ?? 0.072) + 0.032 - elbow)
  const elbowX =
    sign *
      ((coat ? 0.014 : -0.004) +
        (sign < 0 ? (skirt ? 0.011 : 0.001) : grip ? 0.008 : 0.005) -
        0.22 * room +
        clearance + extra) +
    balance(0.636) -
    (relaxed ? (sign < 0 ? 0.0026 : 0.005) : 0)
  const elbowZ = sign < 0 ? -0.003 : -0.012
  // 以原腕肘长度解算抬腕高度，避免向前伸手时前臂随深度拉长。
  const side = wristX - sign * elbow - elbowX
  const depth = wristZ - elbowZ + 0.022
  const length = Math.hypot(0.159, reach - elbow, 0.022)
  const height = Math.sqrt(Math.max(0.011, length * length - side * side - depth * depth))
  const drop = sign < 0 ? -0.014 : 0.008
  const rise = drop + 0.159 - height
  return { wristX, wristZ, elbowX, elbowZ, side, depth, length, height, drop, rise }
}

// 手掌横向的原始坐标轴相对正前方偏转约 25 度。把提手和四指弯曲放在同一个掌心坐标系。
const handleAngle = -0.82
const handleX = -0.0085
const handleZ = 0.021
function hand(x: number, h: number, z: number, sign: number, reach: number, grip: boolean): Point {
  const dx = x * sign - reach
  const dz = z - handleZ
  const across = 0.90752 * dx + 0.42 * dz
  const along = 0.90752 * dz - 0.42 * dx
  const palm = ramp(h, 0.51, 0.441)
  const thumb = ramp(-across, -0.004, 0.017) * ramp(along, 0.003, 0.03) * ramp(h, 0.478, 0.429)
  const outer = 1 - ramp(along, -0.02, 0.017)
  // 指尖从掌指关节开始弯曲，无名指和小指多屈一点。指腹和指背沿各自半径转到同一角度。
  const length = Math.max(0, (grip ? 0.443 : 0.438) - h)
  const radius = grip ? 0.0212 : 0.139 - 0.049 * outer + (sign < 0 ? 0.008 : 0)
  const pivot = grip ? handleX : 0.009 - radius
  // 近节从指根向下放松，越过近指间关节后弯曲半径变小，末节自然回收。
  const folded = grip ? 0 : bend(length - 0.018 + 0.003 * outer, 0.004) * (1 - thumb)
  const distal = 0.047 - 0.014 * outer + (sign < 0 ? 0.005 : 0)
  const flex = ((1 - thumb) * length - folded) / radius
  const tip = flex + folded / distal
  const reachIn = across - pivot
  const end = distal + across - 0.009
  const curled = across + reachIn * (Math.cos(flex) - 1) + end * (Math.cos(tip) - Math.cos(flex))
  const y = length * (1 - thumb) - reachIn * Math.sin(flex) - end * (Math.sin(tip) - Math.sin(flex))
  const u = curled + thumb * (grip ? 0.002 : 0.0125) - palm * (grip ? 0 : 0.005)
  const v = along * (1 - (grip ? 0.295 : 0.161) * ramp(h, 0.454, 0.389)) - 0.011 * thumb
  // 腕骨以下轻微向尺侧或桡侧偏转，掌根与前臂相切。手提包仍固定在提手坐标系。
  const tilt = grip ? 0 : (sign < 0 ? 0.092 : -0.068) * ramp(h, 0.48, 0.432)
  const c = Math.cos(tilt),
    s = Math.sin(tilt)
  const down = 0.477 - h - y + thumb * (grip ? 0.005 : 0.004)
  const forward = v * c - down * s
  const angle = -0.43345 + ((grip ? handleAngle : sign < 0 ? -0.54 : -0.255) + 0.43345) * palm
  const drift = ramp(h, 0.477, 0.405)
  return [
    sign * (u * Math.cos(angle) + forward * Math.sin(angle) - dx - (sign < 0 ? 0.004 : 0) * drift),
    0.477 - h - down * c - v * s,
    forward * Math.cos(angle) - u * Math.sin(angle) - dz + (sign < 0 ? -0.003 : 0) * drift,
  ]
}

// 局部距离约束只在换装时运行。限制腕骨、虎口和指节的皮肤边长变化，保留原手部截面。
function relaxHands(mesh: Mesh, v: Float32Array) {
  const { armWeights, indices, vertices: base } = mesh
  if (!armWeights) return
  // 先稳住掌心的长边，再收短边。若反过来，虎口与指甲处的小面片容易被相邻大面拉开。
  const bins: number[][] = [[], [], [], []]
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k]
    if (armWeights[i] < 220 || base[i * S + 1] > 0.01) continue
    const j = indices[k % 3 === 2 ? k - 2 : k + 1]
    if (j < i) continue
    const a = i * S,
      b = j * S
    const d =
      (base[a] - base[b]) ** 2 + (base[a + 1] - base[b + 1]) ** 2 + (base[a + 2] - base[b + 2]) ** 2
    if (d > 1e-12) bins[d > 15e-6 ? 0 : d > 4.9e-6 ? 1 : d > 1.36e-6 ? 2 : 3].push(a, b, d)
  }
  for (let step = 0; step < 6; step++)
    for (const edges of bins)
      for (let i = 0; i < edges.length; i += 3) {
        const a = edges[i],
          b = edges[i + 1],
          rest = edges[i + 2]
        const x = v[b] - v[a],
          y = v[b + 1] - v[a + 1],
          z = v[b + 2] - v[a + 2]
        const ratio = (x * x + y * y + z * z) / rest
        if (ratio < 1e-10 || (ratio >= 0.81 && ratio <= 1.21)) continue
        const correction = 0.5 * (1 - (ratio < 1 ? 0.9 : 1.1) / Math.sqrt(ratio))
        v[a] += x * correction
        v[a + 1] += y * correction
        v[a + 2] += z * correction
        v[b] -= x * correction
        v[b + 1] -= y * correction
        v[b + 2] -= z * correction
      }
}

export function stand(
  mesh: Mesh,
  figure?: Figure,
  coat = false,
  carrying = false,
  skirt = false,
): Mesh {
  if (mesh.slot === '背景' || mesh.rest) return mesh
  const v = mesh.vertices.slice()
  const bag = mesh.slot === '包袋'
  const pants = mesh.slot === '下装' && !mesh.skirt
  const reach = figure?.reach ?? 0.161
  const left = armPose(-1, figure, coat, false, skirt)
  const right = armPose(1, figure, coat, carrying || bag, skirt)
  for (let j = 0; j < v.length; j += S) {
    const x = v[j],
      h = v[j + 1] + 0.5,
      z = v[j + 2]
    const sign = x < 0 ? -1 : 1
    let weight = j >= (mesh.sleeveOffset ?? Infinity) ? 1 : (mesh.armWeights?.[j / S] ?? 0) / 255
    // 上臂靠近躯干时平滑分配变形，避免腋窝内侧的窄面片翻转。
    if (mesh.armWeights && h > 0.713 && h < 0.79)
      weight +=
        (ramp(Math.abs(x), 0.06, 0.119) - weight) * ramp(h, 0.713, 0.738) * ramp(h, 0.79, 0.754)
    let [X, Y, Z] = poseUpperBody(x, h, z, !mesh.garment)
    if (bag) {
      // 包身沿大腿外侧转开，双提手只在抓握处合拢，避免将包身按手臂的权重拉弯。
      const dx = x - reach - 0.014
      const dz = (z - 0.03) * (1 - 0.68 * ramp(h, 0.376, 0.431))
      const u = handleX + dz,
        v = -dx
      X = right.wristX + u * Math.cos(handleAngle) + v * Math.sin(handleAngle)
      Y = h + right.rise + 0.006 + 0.009 * ramp(h, 0.402, 0.432) * (dx / 0.047) ** 2
      Z = right.wristZ + handleZ + v * Math.cos(handleAngle) - u * Math.sin(handleAngle)
    } else if (weight) {
      const p = sign < 0 ? left : right
      const elbow = ramp(h, 0.8, 0.633)
      const wrist = (bend(0.636 - h, 0.042) - bend(0.477 - h, 0.022)) / 0.159
      const arm = weight * ramp(h, 0.803, 0.695)
      const dx = p.elbowX * elbow + (p.wristX - sign * reach - p.elbowX) * wrist
      const dz = p.elbowZ * elbow + (p.wristZ - p.elbowZ) * wrist
      const dy = p.drop * (1 - wrist) + p.rise * wrist
      // 最小旋转把袖口和前臂截面转到与腕肘轴垂直，手掌从腕骨向下逐渐离开前臂方向。
      const across = x - sign * (figure?.arm(h) ?? reach)
      const front = z + 0.009 - 0.022 * wrist
      const axis =
        ((p.side * across + p.depth * front) / p.length) *
        ramp(h, 0.661, 0.575) *
        ramp(h, 0.452, 0.502)
      X += arm * (x + dx - (axis * p.side) / (p.length + p.height) - X)
      Y += arm * (h + dy + axis - Y)
      Z += arm * (z + dz - (axis * p.depth) / (p.length + p.height) - Z)
      if (mesh.armWeights && h < 0.51) {
        const d = hand(x, h, z, sign, reach, carrying && sign > 0)
        X += weight * d[0]
        Y += weight * d[1]
        Z += weight * d[2]
      }
    } else if (h < 0.47) {
      // 承重腿伸直，前腿膝盖放松并略微内收。裙摆随腿部共同移动，中缝连续。
      // 版型按左右等长裁片输出。宽裤腿内缘可能越过中线，按所属裁片跟随膝盖。
      const side = pants ? (j < v.length / 2 ? -1 : 1) : sign
      const seam = (figure?.crotch ?? 0.46) - 0.026
      const join = pants ? ramp(h, seam - 0.067, seam) : 1
      const leg = side * (1 - join * (1 - ramp(Math.abs(x), 0, mesh.skirt ? 0.165 : 0.02)))
      // 错步位移沿髋到踝的全长分摊，在两端平滑衔接，防止膝部提前伸到脚踝前方。
      const step = (bend(0.44 - h, 0.03) - bend(0.114 - h, 0.036)) / 0.326
      const knee = 4 * step * (1 - step)
      const free = Math.max(0, leg)
      const ankle = ramp(h, 0.211, 0.086)
      const turn = leg * (side < 0 ? 0.175 : 0.23) * ankle
      const dx = x - side * 0.065,
        dz = z - 0.031
      X += step * (-0.008 - 0.013 * leg) - 0.0018 * free * knee
      Z += step * (0.0125 + 0.0495 * leg) + 0.005 * free * knee
      Y += 0.0016 * free * knee
      // 足踝以下整体绕鞋底中心旋转，鞋和脚同步，前掌和后跟保持着地。
      X += dx * (Math.cos(turn) - 1) + dz * Math.sin(turn)
      Z += dz * (Math.cos(turn) - 1) - dx * Math.sin(turn)
    }
    // 只给人台穿下装或鞋时，腰以下跟随衣片，上半身和双手留在自然下垂的原站姿。
    if (mesh.restUpper) {
      const arm = (mesh.armWeights?.[j / S] ?? 0) / 255
      const mix = Math.max(arm, ramp(h, 0.589, 0.697))
      X += (mesh.restUpper[j] + sign * arm * 0.008 - X) * mix
      Y += (mesh.restUpper[j + 1] + 0.5 - Y) * mix
      Z += (mesh.restUpper[j + 2] - Z) * mix
    }
    v[j] = X
    v[j + 1] = Y - 0.5
    v[j + 2] = Z
    v[j + 3] = v[j + 4] = v[j + 5] = 0
  }
  if (!mesh.restUpper) relaxHands(mesh, v)
  calculateNormals(v, mesh.indices)
  if (mesh.sleeveOffset && figure) {
    // 上臂和衣身是独立裁片。靠近肩缝逐渐切换到同一弧面法线，保留袖管的真实褶皱。
    const seam = figure.sh - 0.012
    for (let j = 0; j < v.length; j += S) {
      const x = mesh.vertices[j],
        y = mesh.vertices[j + 1] + 0.5,
        z = mesh.vertices[j + 2]
      const t = ramp(y, 0.721, 0.77) * ramp(Math.abs(x), seam - 0.059, seam - 0.021) * 0.94
      if (t <= 0) continue
      const nx = (Math.sign(x) * bend(Math.abs(x) - seam + 0.014, 0.024)) / 0.045
      const ny = (y - 0.762) / 0.047,
        nz = (z + 0.006) / 0.037
      const factor = t / (Math.hypot(nx, ny, nz) || 1)
      const a = v[j + 3] * (1 - t) + nx * factor
      const b = v[j + 4] * (1 - t) + ny * factor
      const c = v[j + 5] * (1 - t) + nz * factor
      const norm = Math.hypot(a, b, c) || 1
      v[j + 3] = a / norm
      v[j + 4] = b / norm
      v[j + 5] = c / norm
    }
  }
  // 针织起伏和摆姿都会重算法线，后缝两侧仍需共享同一个反光方向。
  joinBackSeams(v, mesh.backSeams)
  return { ...mesh, vertices: v }
}

// 位置和高斯椭球同时变换。对发束求局部雅可比，协方差更新为 JΣJᵀ，只在首次加载时计算。
export function poseHair(source: Cloud): Cloud {
  const p = source.pts.slice()
  const step = 0.0001
  for (let i = 0; i < p.length; i += 13) {
    const x = p[i],
      y = p[i + 1] + 0.5,
      z = p[i + 2]
    const q = poseUpperBody(x, y, z)
    const dx = poseUpperBody(x + step, y, z),
      dy = poseUpperBody(x, y + step, z),
      dz = poseUpperBody(x, y, z + step)
    const j = q.map((v, k) => [(dx[k] - v) / step, (dy[k] - v) / step, (dz[k] - v) / step])
    p[i] = q[0]
    p[i + 1] = q[1] - 0.5
    p[i + 2] = q[2]
    const a = p[i + 7],
      b = p[i + 8],
      c = p[i + 9],
      d = p[i + 10],
      e = p[i + 11],
      f = p[i + 12]
    let k = i + 7
    for (let row = 0; row < 3; row++) {
      const [u, v, w] = j[row]
      for (let col = row; col < 3; col++) {
        const [r, s, t] = j[col]
        p[k++] =
          (a * u + b * v + c * w) * r + (b * u + d * v + e * w) * s + (c * u + e * v + f * w) * t
      }
    }
  }
  return { pts: p, count: source.count }
}
