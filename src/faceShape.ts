// 轮廓带依次覆盖颧弓、面颊、下颌角、前颌和下巴。每项为相对底模的半宽变化（身高千分比）。
// 只保留对称轮廓的采样值，头部倾斜和轻微偏航不会被直接烘进脸型。
export type FaceContour = { offsets: number[]; length: number }
export const faceShapes = ['鹅蛋脸', '圆脸', '方脸', '长脸', '心形脸'] as const
export type FaceShape = (typeof faceShapes)[number] | '照片轮廓' | '原脸型'

const presets: Record<(typeof faceShapes)[number], FaceContour> = {
  鹅蛋脸: { offsets: [0.3, 1.4, 1.8, 1.6, 1.1, 0.8], length: 0.6 },
  圆脸: { offsets: [2.5, 4.4, 5.2, 5.0, 4.1, 2.9], length: -3.5 },
  方脸: { offsets: [1.6, 3.6, 6.7, 6.9, 5.2, 3.1], length: 0.8 },
  长脸: { offsets: [-2.8, -2.2, -1.5, -0.5, 0.2, 0.4], length: 5 },
  心形脸: { offsets: [2.7, 1.3, -1, -2.8, -2.8, -1.9], length: 1.4 },
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
type Point = { x: number; y: number }
const bands = [0.21, 0.45, 0.62, 0.76, 0.86, 0.935]

// 眼轴为零点，下巴为 1。不同脸型上的同一关键点高度会变化，先在相同截面重采样。
export function measureContour(p: Point[]): number[] | undefined {
  const chin = p[152].y
  const pairs = [
    [127, 356],
    [234, 454],
    [93, 323],
    [132, 361],
    [58, 288],
    [172, 397],
    [136, 365],
    [150, 379],
    [149, 378],
    [176, 400],
    [148, 377],
  ]
  const rows = pairs.map(([a, b]) => ({
    y: (p[a].y + p[b].y) / (2 * chin),
    width: p[b].x - p[a].x,
  }))
  const span = rows[1].width
  if (
    rows.some(
      ({ y, width }, i) =>
        !Number.isFinite(y + width) ||
        width <= 0 ||
        width > span * 1.16 ||
        (i > 0 && y <= rows[i - 1].y),
    ) ||
    rows[0].y >= bands[0] ||
    rows[rows.length - 1].y < 0.94 ||
    !(span > 0)
  )
    return
  const widths = bands.map((t) => {
    const j = rows.findIndex((r) => r.y >= t)
    const a = rows[j - 1],
      b = rows[j]
    return a.width + ((b.width - a.width) * (t - a.y)) / (b.y - a.y)
  })
  // 眼距提供绝对尺度，用轮廓比例补偿近距离拍摄造成的透视缩小。
  const scale = clamp(18.3 * span, 38, 44) / span
  return [...widths.map((w) => w * scale), clamp((chin - 1.78) * 22, -4.2, 4.2)]
}

export function contourFor(
  shape: FaceShape,
  measured: number[] | undefined,
  male: boolean,
): FaceContour | undefined {
  if (shape === '原脸型') return
  if (shape !== '照片轮廓') return presets[shape]
  if (!measured) return
  // 与男女网格相同高度的皮肤侧缘比较，排除耳廓和后颈。
  const base = male ? [39.8, 35.2, 30.8, 25.5, 20.4, 14.8] : [39.4, 33.2, 27.3, 22.1, 17.1, 12.2]
  const diff = base.map((w, i) => clamp(measured[i] - w, -5, 6.6))
  return {
    offsets: diff.map((v, i) => 0.6 * v + 0.2 * ((diff[i - 1] ?? v) + (diff[i + 1] ?? v))),
    length: measured[6],
  }
}

// 将截面差平滑地传给侧脸。保留唇线、眼眶、后脑和脖子，不把颈部误当成下颌。
export function shapeVertex(v: Float32Array, i: number, c: FaceContour, male: boolean) {
  const x = v[i] * 1000,
    y = (v[i + 1] + 0.5) * 1000,
    z = v[i + 2] * 1000
  if (y < 852 || y > 963 || z < -17) return
  const t = (930 - y) / (male ? 68 : 65)
  const side = Math.abs(x)
  const cheek = smooth(-17, 9, z) * smooth(963, 928, y)
  const neck = smooth(0.52, 0.95, t)
  const facial = cheek * (1 - neck + neck * smooth(3, 28, z))
  if (!facial) return
  const { offsets, length } = c
  let j = 0
  while (j < bands.length - 2 && t > bands[j + 1]) j++
  const blend = clamp((t - bands[j]) / (bands[j + 1] - bands[j]), 0, 1)
  const a = offsets[j],
    b = offsets[j + 1]
  const m0 = (b - (offsets[j - 1] ?? a)) * 0.5,
    m1 = ((offsets[j + 2] ?? b) - a) * 0.5
  const delta =
    a + blend * (m0 + blend * (3 * (b - a) - 2 * m0 - m1 + blend * (m0 + m1 - 2 * (b - a))))
  const r = smooth(0.25, 1, t)
  const lateral = smooth(12 - 12 * r, 36 - 22 * r, side)
  v[i] += 0.001 * Math.sign(x) * delta * lateral * facial
  v[i + 1] -= 0.001 * length * smooth(0.2, 1, t) * facial
  v[i + 2] += 0.00022 * delta * facial * smooth(7, 24, side) * smooth(0.07, 0.44, t)
}
