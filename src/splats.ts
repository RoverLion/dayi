import type { Scans, Profile } from './store'
export type Cloud = { pts: Float32Array; count: number }
// 每个点保存三维位置、颜色、不透明度和对称协方差的六个独立分量。
const stride = 13
export function parseSplat(bytes: Uint8Array): Cloud {
  if (!bytes.length || bytes.length % 32 || bytes.length > 32 * 600000)
    throw Error('需要 32 字节记录的 .splat 文件，最多 60 万点')
  const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const out: number[] = []
  const mn = [Infinity, Infinity, Infinity],
    mx = [-Infinity, -Infinity, -Infinity]
  const step = Math.max(1, Math.ceil(bytes.length / 32 / 36000))
  for (let i = 0; i < bytes.length; i += 32 * step) {
    const vals = [0, 4, 8, 12, 16, 20].map((k) => raw.getFloat32(i + k, true))
    if (!vals.every(Number.isFinite) || vals.slice(3).some((s) => s <= 0 || s > 1e6))
      throw Error('高斯点的坐标或尺度无效')
    if (bytes[i + 27] < 4) continue
    const rot = [28, 29, 30, 31].map((n) => bytes[i + n] - 128)
    const len = Math.hypot(...rot) || 1
    const [w, x, y, z] = rot.map((n) => n / len)
    const mat = [
      [1 - 2 * y * y - 2 * z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
      [2 * (x * y + w * z), 1 - 2 * x * x - 2 * z * z, 2 * (y * z - w * x)],
      [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * x * x - 2 * y * y],
    ]
    const cov = (u: number, v: number) =>
      mat[u].reduce((a, b, j) => a + b * mat[v][j] * vals[3 + j] ** 2, 0)
    for (let j = 0; j < 3; j++) {
      mn[j] = Math.min(mn[j], vals[j])
      mx[j] = Math.max(mx[j], vals[j])
    }
    out.push(
      vals[0],
      vals[1],
      vals[2],
      bytes[i + 24] / 255,
      bytes[i + 25] / 255,
      bytes[i + 26] / 255,
      bytes[i + 27] / 255,
      cov(0, 0),
      cov(0, 1),
      cov(0, 2),
      cov(1, 1),
      cov(1, 2),
      cov(2, 2),
    )
  }
  const size = Math.max(...mx.map((x, i) => x - mn[i]))
  if (!out.length || size < 1e-8) throw Error('模型缺少有效空间范围')
  for (let i = 0; i < out.length; i += stride) {
    for (let j = 0; j < 3; j++) out[i + j] = (out[i + j] - (mn[j] + mx[j]) / 2) / size
    for (let j = 7; j < stride; j++) out[i + j] /= size * size
  }
  return { pts: Float32Array.from(out), count: out.length / stride }
}
export function mannequin(p: Profile, scans: Scans): Cloud {
  const out: number[] = []
  const height = Number(p.身高) || 170
  const shoulder = (Number(p.肩宽) || 40) / height / 2
  const chest = (Number(p.胸围) || 90) / height / 5.5
  const waist = (Number(p.腰围) || 73) / height / 5.5
  const hip = (Number(p.臀围) || 94) / height / 5.5
  const inseam = Math.min(0.54, Math.max(0.35, (Number(p.内侧腿长) || height * 0.46) / height))
  type Ring = [number, number, number, number, number]
  const skin = [190, 144, 115],
    shirt = [225, 211, 185],
    pants = [63, 69, 72],
    hair = [51, 39, 32]
  function tube(rings: Ring[], rgb: number[], useScan = false) {
    for (let j = 1; j < rings.length; j++) {
      const a = rings[j - 1],
        b = rings[j],
        num = Math.ceil((b[0] - a[0]) * 196)
      for (let k = 0; k < num; k++) {
        let [y, x, z, rx, rz] = a.map((v, i) => v + ((b[i] - v) * k) / num)
        const ri = Math.min(99, Math.floor(100 * (1 - y)))
        const f = scans.front?.[ri],
          s = scans.side?.[ri]
        if (useScan && f?.width)
          rx = rx * 0.45 + 0.55 * Math.min(rx * 1.32, Math.max(rx * 0.72, f.width / 2))
        if (useScan && s?.width)
          rz = rz * 0.5 + 0.5 * Math.min(rz * 1.4, Math.max(rz * 0.7, s.width / 2))
        const count = Math.ceil(Math.max(rx, rz) * 940)
        for (let l = 0; l < count; l++) {
          const t = ((l + 0.43 * (k % 2)) / count) * Math.PI * 2,
            dx = Math.cos(t),
            dz = Math.sin(t)
          const tint = useScan && f?.width ? f.rgb : rgb
          const shade = 0.76 + 0.18 * dz - 0.15 * dx + 0.035 * Math.cos(24 * t)
          const v = 0.0048 ** 2
          out.push(
            x + rx * dx,
            y - 0.5,
            z + rz * dz,
            ...tint.map((c) => (shade * c) / 255),
            0.86,
            v,
            0,
            0,
            v,
            0,
            v,
          )
        }
      }
    }
  }
  tube(
    [
      [0.815, 0, 0, 0.029, 0.03],
      [0.92, 0, 0, 0.028, 0.03],
    ],
    skin,
  )
  tube(
    [
      [0.865, 0, 0.025, 0.014, 0.024],
      [0.887, 0, 0.014, 0.04, 0.047],
      [0.94, 0, 0, 0.05, 0.059],
      [0.98, 0, 0, 0.031, 0.04],
    ],
    skin,
  )
  tube(
    [
      [0.878, 0, -0.038, 0.044, 0.029],
      [0.941, 0, -0.02, 0.056, 0.052],
      [0.966, 0, -0.007, 0.052, 0.06],
      [0.99, 0, -0.007, 0.036, 0.04],
      [1, 0, -0.01, 0.003, 0.005],
    ],
    hair,
  )
  tube(
    [
      [inseam, 0, 0, hip * 0.86, 0.058],
      [0.53, 0, 0, hip, 0.08],
      [0.594, 0, 0, waist * 1.15, 0.066],
    ],
    pants,
    true,
  )
  tube(
    [
      [0.57, 0, 0, waist * 1.2, 0.073],
      [0.64, 0, 0, waist * 1.13, 0.07],
      [0.737, 0, 0.005, chest * 1.12, 0.082],
      [0.799, 0, 0, shoulder * 0.97, 0.065],
      [0.828, 0, 0, 0.072, 0.043],
      [0.841, 0, 0, 0.035, 0.035],
    ],
    shirt,
    true,
  )
  for (const sign of [-1, 1]) {
    const a = shoulder * sign
    tube(
      [
        [0.41, a * 1.49, 0.006, 0.012, 0.01],
        [0.455, a * 1.45, 0, 0.021, 0.014],
        [0.5, a * 1.4, 0, 0.014, 0.016],
      ],
      skin,
    )
    tube(
      [
        [0.477, a * 1.43, 0, 0.023, 0.025],
        [0.645, a * 1.28, -0.009, 0.032, 0.035],
        [0.772, a * 0.97, 0, 0.04, 0.045],
        [0.806, a * 0.9, 0, 0.019, 0.027],
      ],
      shirt,
    )
    tube(
      [
        [0.048, 0.072 * sign, 0, 0.039, 0.043],
        [0.21, 0.064 * sign, 0, 0.038, 0.042],
        [0.38, 0.056 * sign, 0, hip * 0.48, 0.061],
        [inseam + 0.058, hip * 0.48 * sign, 0, hip * 0.48, 0.065],
      ],
      pants,
    )
    tube(
      [
        [0, 0.073 * sign, 0.024, 0.035, 0.069],
        [0.028, 0.073 * sign, 0.025, 0.036, 0.075],
        [0.057, 0.072 * sign, -0.005, 0.026, 0.034],
      ],
      hair,
    )
  }
  return { pts: Float32Array.from(out), count: out.length / stride }
}
// 试衣间用弱透视长焦，外部高斯查看器保持正交投影。lens 是相机距离的倒数。
export const studioLens = 0.355
export function project(
  cloud: Cloud,
  yaw: number,
  pitch: number,
  withDepth = false,
  lens = 0,
  focus = 0,
) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(pitch),
    v = Math.sin(pitch)
  const { pts: p, count } = cloud
  const depth = new Float32Array(count),
    idx = Array.from({ length: count }, (_, i) => i)
  for (let k = 0; k < count; k++) {
    const i = k * stride
    depth[k] = (p[i + 2] * c - p[i] * s) * u + p[i + 1] * v
  }
  idx.sort((a, b) => depth[a] - depth[b])
  const width = withDepth ? 10 : 9
  const buf = new Float32Array(count * width)
  for (let k = 0; k < count; k++) {
    const i = idx[k] * stride,
      j = k * width
    const xx = p[i + 7],
      xy = p[i + 8],
      xz = p[i + 9],
      yy = p[i + 10],
      yz = p[i + 11],
      zz = p[i + 12]
    const z = depth[idx[k]]
    const w = 1 / (1 - lens * z)
    const x = (c * p[i] + s * p[i + 2]) * w
    const y = (u * p[i + 1] - v * (c * p[i + 2] - s * p[i]) - focus) * w
    // 将透视除法的导数合入相机矩阵。每束发丝和发网在焦点切换时使用相同投影。
    const x0 = (c - x * lens * s * u) * w
    const x1 = x * lens * v * w
    const x2 = (s + x * lens * c * u) * w
    const y0 = s * (v - y * lens * u) * w
    const y1 = (u + y * lens * v) * w
    const y2 = c * (y * lens * u - v) * w
    const a = x0 * xx + x1 * xy + x2 * xz
    const b = x0 * xy + x1 * yy + x2 * yz
    const d = x0 * xz + x1 * yz + x2 * zz
    buf[j] = x
    buf[j + 1] = y
    buf[j + 2] = x0 * a + x1 * b + x2 * d
    buf[j + 3] = y0 * a + y1 * b + y2 * d
    buf[j + 4] =
      y0 * y0 * xx + y1 * y1 * yy + y2 * y2 * zz + 2 * (y0 * y1 * xy + y0 * y2 * xz + y1 * y2 * yz)
    if (withDepth) buf[j + 9] = z * w
    for (let t = 0; t < 4; t++) buf[j + 5 + t] = p[i + 3 + t]
  }
  return buf
}
