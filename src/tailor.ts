import { bagBody, shoeColors } from './accessory.ts'
import { createTee } from './tee.ts'
import { armVolume, torsoBlock } from './bodyBlock.ts'
import { squareDress, squareNeck } from './sundress.ts'
import { neckCenter, neckRadius } from './neck.ts'
import type { Garment } from './engine'
import { finishGarment } from './finish.ts'
import type { Profile, Scans } from './store'
import { bound, patternOf, garmentFit, type Cloth } from './fitting.ts'
import { colors, type Raster } from './vision.ts'

export const vertexFloats = 13
type Section = [number, number, number, number?, number?]
type Point = {
  x: number
  y: number
  z: number
  u: number
  v: number
  paint: number
  shade: number
  arc?: number
  height?: number
  region?: number
  dye?: number[]
}
type Surface = (
  p: Point,
  dx: number,
  dz: number,
  angle: number,
  t: number,
  radius: [number, number],
) => void
export type Material = 'skin' | 'hair' | 'eyes' | 'brows' | 'cloth' | 'leather' | 'wool' | 'clay'
export type Mesh = {
  rest?: boolean
  restUpper?: Float32Array
  garment?: Garment
  clothUV?: Float32Array
  // 圆周展开时后缝复制的第二列顶点，前一个顶点属于同一位置的另一侧。
  backSeams?: Uint16Array
  armWeights?: Uint8Array
  sleeveOffset?: number
  shortHair?: boolean
  hairStyle?: import('./hairStyle').HairStyle
  skirt?: boolean
  material?: Material
  slot: string
  vertices: Float32Array
  indices: Uint16Array
  texture?: Raster
}
const pi = Math.PI
const sides = [-1, 1]
const clay = [244, 244, 237]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const bump = (x: number, w: number) => Math.exp(-(x * x) / (w * w))
const smooth = (lo: number, hi: number, x: number) => {
  const t = bound((x - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}

// 每个部件有独立顶点、纹理坐标与索引。相邻截面间插值，沿环累加法线消除接缝。
function meshBuilder(slot: string, texture?: Raster) {
  const verts: number[] = [],
    indices: number[] = []
  const textile = ['上衣', '外套', '连衣裙', '下装'].includes(slot)
  const uv: number[] = []
  const backSeams: number[] = []
  const stride = vertexFloats
  function vertex(p: Point, rgb: number[], arc: number, y: number) {
    const dye = p.dye ?? rgb
    verts.push(
      p.x,
      p.y - 0.5,
      p.z,
      0,
      0,
      0,
      dye[0] / 255,
      dye[1] / 255,
      dye[2] / 255,
      p.u,
      p.v,
      p.paint,
      p.shade,
    )
    if (textile) uv.push(p.arc ?? arc, p.height ?? y, p.region ?? 0)
  }
  function loft(
    rows: Section[],
    rgb: number[],
    surface?: Surface,
    n = 48,
    open = 0,
    density = 139,
    split = textile,
  ) {
    const offset = verts.length / stride
    // 后中缝复制一列顶点，防止跨缝的三角形把整圈纹样压成一条竖线。
    const cols = n + Number(!!open) + Number(split)
    const bottom = rows[0][0],
      height = rows[rows.length - 1][0] - bottom
    // 以胸围或肘围的参考截面展开圆周。同一列从肩到腰始终对应同一根经线。
    const target = rows[0][3] ? 0.61 : 0.734
    const reference = rows.reduce((a, b) =>
      Math.abs(a[0] - target) < Math.abs(b[0] - target) ? a : b,
    )
    let arc = reference[1] * open
    let lastX = Math.sin(open),
      lastZ = Math.cos(open)
    const ring = Array.from({ length: cols }, (_, i) => {
      const column = split && i > n / 2 ? i - 1 : i
      const angle = open + ((2 * pi - 2 * open) * column) / n
      const dx = Math.sin(angle),
        dz = Math.cos(angle)
      if (split && i === n / 2 + 1) arc = -arc
      else if (textile) arc += Math.hypot(reference[1] * (dx - lastX), reference[2] * (dz - lastZ))
      lastX = dx
      lastZ = dz
      return { column, angle, dx, dz, arc }
    })
    let level = 0
    for (let j = 1; j < rows.length; j++) {
      const a = rows[j - 1],
        b = rows[j]
      const steps = Math.max(1, Math.ceil((b[0] - a[0]) * density))
      for (let k = j === 1 ? 0 : 1; k <= steps; k++, level++) {
        const r = k / steps
        const y = mix(a[0], b[0], r)
        // 以相邻截面的斜率平滑过渡，衣领、袖笼和胯部不再产生分段折角。
        const radius = (i: 1 | 2) => {
          const before = rows[j - 2] || a,
            after = rows[j + 1] || b
          const d = b[0] - a[0]
          const m = ((b[i] - before[i]) * d) / Math.max(0.00001, b[0] - before[0])
          const n = ((after[i] - a[i]) * d) / Math.max(0.00001, after[0] - a[0])
          return Math.max(
            0,
            mix(a[i], b[i], r * r * (3 - 2 * r)) + r * (1 - r) * ((1 - r) * m - r * n),
          )
        }
        const rx = radius(1),
          rz = radius(2)
        const cx = mix(a[3] ?? 0, b[3] ?? 0, r),
          cz = mix(a[4] ?? 0, b[4] ?? 0, r)
        const t = (y - bottom) / height
        for (let i = 0; i < cols; i++) {
          const { column, angle, dx, dz, arc } = ring[i]
          const p: Point = {
            x: cx + rx * dx,
            arc,
            y,
            z: cz + rz * dz,
            u: 0.5 + 0.5 * dx,
            v: 1 - t,
            paint: 0,
            shade: 1,
          }
          surface?.(p, dx, dz, angle, t, [rx, rz])
          if (split && i === n / 2 + 1) backSeams.push(verts.length / stride)
          vertex(p, rgb, arc, y)
          if (level && column < n && !(split && i === n / 2)) {
            const cur = offset + level * cols + i,
              next = offset + level * cols + ((i + 1) % cols)
            indices.push(cur - cols, next - cols, cur, cur, next - cols, next)
          }
        }
      }
    }
  }
  function ribbon(rows: Point[][], rgb: number[]) {
    for (let j = 0; j < rows.length; j++) {
      const w = rows[j].length
      for (let k = 0; k < w; k++) {
        const p = rows[j][k],
          i = verts.length / stride
        vertex(p, rgb, p.x, p.y)
        if (j && k) indices.push(i - w - 1, i - w, i - 1, i - 1, i - w, i)
      }
    }
  }
  function oval(
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    rgb: number[],
    n = 20,
  ) {
    const rows: Section[] = []
    for (let i = 0; i <= 12; i++) {
      const t = (pi * i) / 12
      rows.push([y - ry * Math.cos(t), rx * Math.sin(t), rz * Math.sin(t), x, z])
    }
    loft(rows, rgb, undefined, n)
  }
  function finish(): Mesh {
    if (verts.length / stride > 65535) throw Error('单件网格顶点过多')
    calculateNormals(verts, indices)
    return {
      slot,
      texture,
      clothUV: textile ? Float32Array.from(uv) : undefined,
      backSeams: backSeams.length ? Uint16Array.from(backSeams) : undefined,
      vertices: Float32Array.from(verts),
      indices: Uint16Array.from(indices),
    }
  }
  return { loft, oval, finish, ribbon, size: () => verts.length }
}

// 模特的占位值与手填值在表面上相同，用弱引用记录来源，不向用户档案写入额外字段。
const profileOrigins = new WeakMap<Profile, { manual: Profile; male: boolean }>()
export function markFigureProfile<T extends Profile>(
  resolved: T,
  manual: Profile,
  mode: string,
): T {
  profileOrigins.set(resolved, { manual: { ...manual }, male: mode === '男模' })
  return resolved
}
export function proportions(profile: Profile, scans: Scans) {
  const source = profileOrigins.get(profile)
  const manual = source?.manual ?? profile
  const male = source?.male ?? false
  const h = bound(+profile.身高 || 170, 120, 230)
  const ratio = (key: string, d: number, div: number, min: number, max: number) =>
    bound((+profile[key] || d) / h / div, min, max)
  const measured = (
    key: string,
    d: number,
    y: number,
    lo: number,
    hi: number,
  ): [number, number] => {
    const r = ratio(key, d, 5.52, lo, hi)
    const adjust = (v: number, val?: number) =>
      +manual[key] > 0 || !val ? v : mix(v, bound(val / 2, 0.8 * v, 1.22 * v), 0.38)
    return [adjust(r, scans.front?.[y]?.width), adjust(r * 0.77, scans.side?.[y]?.width)]
  }
  const [ch, cd] = measured('胸围', 88, 27, 0.068, 0.154),
    [wa, wd] = measured('腰围', 70, 39, 0.049, 0.151),
    [hip, hd] = measured('臀围', 94, 48, 0.074, 0.159)
  const sh = ratio('肩宽', 39, 2, 0.084, 0.16)
  const reach = Math.max(sh + 0.051, hip + 0.058, wa + 0.065, ch + 0.049)
  const crotch = ratio('内侧腿长', 79, 1, 0.395, 0.515)
  const arm = (y: number) =>
    mix(reach, sh - 0.009, bound((y - 0.477) / 0.31, 0, 1)) +
    Math.max(0, Math.max(ch, wa * 0.9) - sh + 0.012) * bump(y - 0.716, 0.058)
  const leg = (y: number) => mix(0.065, hip * 0.48, bound(y / 0.46, 0, 1))
  const fit = {
    chest: ch * h * 5.52,
    waist: wa * h * 5.52,
    hip: hip * h * 5.52,
    shoulder: sh * h * 2,
    inseam: crotch * h,
  }
  return { ch, cd, wa, wd, hip, hd, sh, reach, crotch, arm, leg, height: h, male, fit }
}
export type Figure = ReturnType<typeof proportions>
export function whiteModel(f: Figure) {
  const { loft, oval, finish } = meshBuilder('白模')
  const volumeAt = armVolume(f)
  const { sh, ch, cd, wa, wd, hip, hd, crotch, arm, leg, reach } = f
  loft(
    [
      [0.805, 0.034, 0.038],
      [0.85, 0.025, 0.027, 0, -0.005],
      [0.905, 0.026, 0.032, 0, -0.006],
    ],
    clay,
    (p, x, z, a, t) => {
      p.shade = 0.94 - 0.11 * t
    },
  )
  loft(
    [
      [0.867, 0.006, 0.01, 0, 0.039],
      [0.873, 0.019, 0.024, 0, 0.027],
      [0.887, 0.031, 0.042, 0, 0.012],
      [0.908, 0.039, 0.054, 0, 0.003],
      [0.93, 0.044, 0.059, 0, -0.002],
      [0.954, 0.044, 0.055, 0, -0.005],
      [0.972, 0.04, 0.047, 0, -0.005],
      [0.986, 0.031, 0.036, 0, -0.005],
      [0.996, 0.018, 0.023, 0, -0.004],
      [1, 0.001, 0.001, 0, -0.004],
    ],
    clay,
    (p, x, z) => {
      if (z > 0)
        p.z +=
          bump(x, 0.16) * (0.012 * bump(p.y - 0.911, 0.009) + 0.005 * bump(p.y - 0.919, 0.018)) -
          0.0035 * bump(Math.abs(x) - 0.37, 0.22) * bump(p.y - 0.928, 0.008)
    },
    64,
  )
  loft(
    [
      [crotch - 0.003, hip * 0.37, hd * 0.4],
      [crotch + 0.024, hip * 0.91, hd * 0.92, 0, -0.003],
      [0.529, hip, hd, 0, -0.005],
      [0.558, mix(hip, wa, 0.33), mix(hd, wd, 0.27), 0, -0.003],
      [0.604, wa, wd],
      [0.636, wa * 0.99, wd],
      [0.68, mix(wa, ch, 0.57), mix(wd, cd, 0.48)],
      [0.73, ch, cd, 0, 0.006],
      [0.756, ch, cd * 0.95, 0, 0.003],
      [0.79, sh * 0.95, 0.056],
      [0.803, sh * 0.89, 0.05],
      [0.816, 0.067, 0.042],
      [0.833, 0.029, 0.03],
      [0.839, 0.022, 0.026],
    ],
    clay,
  )
  for (const sign of sides) {
    oval(0.043 * sign, 0.917, -0.003, 0.006, 0.013, 0.008, clay)
    const armRow = (y: number, w: number, d: number, z = 0): Section => {
      const scale = 1 + volumeAt(y)
      return [y, w * scale, d * scale, arm(y) * sign, z]
    }
    loft(
      [
        armRow(0.475, 0.013, 0.015, 0.014),
        armRow(0.511, 0.016, 0.019, 0.006),
        armRow(0.567, 0.023, 0.024, -0.002),
        armRow(0.603, 0.023, 0.024, -0.009),
        armRow(0.629, 0.021, 0.022, -0.01),
        armRow(0.691, 0.025, 0.03, -0.007),
        armRow(0.748, 0.031, 0.035),
        armRow(0.778, 0.033, 0.038),
        armRow(0.794, 0.029, 0.032),
        armRow(0.806, 0.019, 0.024),
        armRow(0.811, 0.003, 0.006),
      ],
      clay,
    )
    const x = sign * reach
    loft(
      [
        [0.394, 0.003, 0.006, x + sign * 0.004, 0.016],
        [0.403, 0.008, 0.016, x + sign * 0.004, 0.018],
        [0.435, 0.011, 0.022, x + sign * 0.004, 0.019],
        [0.46, 0.012, 0.021, x + sign * 0.002, 0.018],
        [0.48, 0.0135, 0.015, x, 0.013],
      ],
      clay,
      undefined,
      24,
    )
    oval(x - sign * 0.007, 0.438, 0.039, 0.006, 0.019, 0.006, clay)
    const legRow = (y: number, w: number, d: number, z = 0): Section => [y, w, d, leg(y) * sign, z]
    loft(
      [
        legRow(0.027, 0.018, 0.023, -0.005),
        legRow(0.072, 0.017, 0.019, -0.007),
        legRow(0.116, 0.019, 0.023, -0.009),
        legRow(0.181, 0.03, 0.035, -0.01),
        legRow(0.206, 0.031, 0.035, -0.007),
        legRow(0.249, 0.025, 0.03, 0.002),
        legRow(0.279, 0.029, 0.034, 0.007),
        legRow(0.303, 0.031, 0.038, 0.007),
        legRow(0.367, 0.039, 0.05, 0.001),
        legRow(crotch - 0.032, hip * 0.46, hd * 0.78),
        legRow(crotch + 0.019, hip * 0.51, hd * 0.86),
        legRow(0.516, hip * 0.46, hd * 0.81, -0.006),
        legRow(0.542, hip * 0.38, hd * 0.6, -0.004),
      ],
      clay,
    )
    loft(
      [
        [0.002, 0.018, 0.052, sign * 0.065, 0.029],
        [0.008, 0.025, 0.066, sign * 0.065, 0.031],
        [0.019, 0.026, 0.066, sign * 0.065, 0.031],
        [0.027, 0.024, 0.056, sign * 0.065, 0.023],
        [0.044, 0.02, 0.034, sign * 0.065, 0.002],
        [0.062, 0.016, 0.018, sign * 0.065, -0.006],
      ],
      clay,
      undefined,
      32,
    )
  }
  return finish()
}

const edge = (x: number) => bound(x * 4.5, 0, 1)
function printAt(
  p: Point,
  cloth: Cloth | undefined,
  x: number,
  z: number,
  v: number,
  span = 1,
  center = 0.5,
) {
  if (!cloth) return
  p.v = bound(v, 0.012, 0.987)
  const row = cloth.at(p.v)
  p.u = row.left + (row.right - row.left) * bound(center + span * 0.476 * x, 0.02, 0.98)
  p.paint = edge(z)
  if (cloth.striped && z < 0.25) {
    p.paint = 1
    p.u = mix(0.51 + 0.09 * x, p.u, edge(z))
  }
}
function fold(p: Point, dx: number, dz: number, t: number, size: number) {
  const d =
    size *
    (0.51 * Math.sin(t * 11 + p.y * 4) +
      0.31 * Math.sin(t * 18 - p.y * 6) +
      0.18 * Math.sin(t * 7 - p.y * 17))
  p.x += d * dx
  p.z += d * dz
}

// 沿平铺图的左右外缘向内找透明缝，单独展开袖片，避免把底色或衣身拉到手腕上。
function sleeveBand(cloth: Cloth, v: number, side: number) {
  const { width, height, data } = cloth.raw
  const row = cloth.at(v)
  const edge = side < 0 ? row.left : row.right
  const span = row.right - row.left
  const start = Math.round(edge * width) - (side > 0 ? 1 : 0)
  const max = Math.floor(span * width * 0.22)
  const pos = Math.floor(v * height) * width + start
  let run = 0
  while (run < max && data[(pos - run * side) * 4 + 3] > 150) run++
  const band = run / width
  const inset = Math.min(band * 0.25, 2 / width)
  return { center: edge - (side * band) / 2, radius: band / 2 - inset, valid: run > 4 }
}

// 依照前片实际起伏缝合门襟。通过横向插值采样，各尺码的扣子、领边均跟随衣身。
type FrontRow = { y: number; points: Point[] }
// 依照包边的实际高低取截面，前中线、肩点和后领的松量各自变化。
function neckAt(z: number, frame: number, high = false) {
  const face = Math.max(0, z)
  const center = neckCenter(!!frame)
  const height = high
    ? 0.841 - 0.016 * face ** 1.5 + 0.0025 * Math.max(0, -z)
    : 0.83 - 0.0195 * face ** 1.35 + 0.004 * Math.max(0, -z)
  const radius = neckRadius(height - (high ? 0.002 : 0), z, !!frame) + (high ? 0.0016 : 0.0006)
  return { radius, center, height }
}

// 从缝线到领口内折边的半径、抬升量和遮光系数。使用衣身原有的环列，避免另贴领圈产生裂缝。
const binding = [
  [1.28, -0.0055, 0.94],
  [1.08, -0.0045, 0.78],
  [1.02, -0.0035, 0.93],
  [0.95, -0.0022, 1.018],
  [0.68, -0.0006, 1.01],
  [0.41, 0.0012, 0.99],
  [0.26, 0.0022, 0.96],
  [0.14, 0.0017, 0.82],
  [0.025, 0, 0.68],
  [-0.21, -0.0025, 0.59],
]
function bindCrewNeck(
  p: Point,
  x: number,
  z: number,
  y: number,
  frame: number,
  knit: boolean,
  cable: boolean,
  trim?: number[],
) {
  const idx = bound(Math.round((y - 0.84) * 1000), 0, binding.length - 1)
  const [offset, rise, shade] = binding[idx]
  const { radius, center, height } = neckAt(z, frame)
  const width = (0.011 + 0.005 * z) * (cable ? 0.83 : knit ? 1.2 : 0.94)
  const r = radius + width * offset
  p.x = x * r
  p.z = center + z * r
  // 侧颈处斜方肌承托了包边。前面的缝线下垂，肩侧的缝线平贴。
  const shoulder = bump(z + 0.19, 0.47) * frame
  p.y = height + rise * (knit && !cable ? 1.21 : 1) * (1 - 0.89 * shoulder) + 0.0019 * shoulder
  p.shade = shade
  if (knit || trim) {
    p.paint = 0
    if (cable) {
      p.dye = [249, 247, 243]
      p.region = 3
    } else if (trim) {
      p.dye = trim
      p.region = -1
    } else p.region = 2
  }
}
const neckline = (y: number) => Math.max(0, (y - 0.726) * 0.46)
function closure(
  builder: ReturnType<typeof meshBuilder>,
  rows: FrontRow[],
  color: number[],
  oxford: boolean,
) {
  for (const row of rows) row.points.sort((a, b) => a.x - b.x)
  function at(row: FrontRow, x: number) {
    const line = row.points
    const found = line.findIndex((p) => p.x >= x)
    const index = found < 0 ? line.length - 1 : Math.max(found, 1)
    const a = line[index - 1],
      b = line[index]
    const t = bound((x - a.x) / Math.max(0.00001, b.x - a.x), 0, 1)
    return { x, y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) }
  }
  const scale = oxford ? 0.54 : 1
  const buttons = Array.from({ length: oxford ? 6 : 4 }, (_, k) => {
    const y = oxford ? mix(rows[0].y + 0.042, 0.794, k / 5) : mix(rows[0].y + 0.018, 0.716, k / 3)
    return rows.reduce((a, b) => (Math.abs(a.y - y) < Math.abs(b.y - y) ? a : b))
  })
  const band = (part: FrontRow[], sign: number) => {
    const edges = [
      -1, -0.98, -0.91, -0.85, -0.79, -0.7, -0.5, -0.22, 0, 0.22, 0.5, 0.7, 0.79, 0.85, 0.91, 0.98,
      1,
    ]
    const strips = part
      .filter((row) => !sign || row.y <= 0.838)
      .map((row) => {
        const radius = row.points[row.points.length - 1].x
        const shoulder = bound((row.y - 0.824) / 0.023, 0, 1)
        const span = oxford ? 0.009 : sign ? 0.01 : 0.0125
        const cx = Math.min(neckline(row.y), radius * 0.772) * sign
        const nearest = buttons.reduce((a, b) =>
          Math.abs(a.y - row.y) < Math.abs(b.y - row.y) ? a : b,
        )
        const dy = (row.y - nearest.y) / scale
        const join = oxford ? 0 : bound((row.y - 0.717) / 0.013, 0, 1)
        return edges.map((t) => {
          // 门襟在纽扣附近受拉并稍微收窄。V 领两侧压住下方的门襟，避免截出一道水平切口。
          const tension = sign ? 0 : bump(dy - 0.002 * t, 0.008)
          const offset = span * t * (1 - 0.034 * tension)
          const p = at(row, cx + offset)
          const edge = Math.abs(t)
          const stitch = bump(edge - 0.85, 0.037)
          const well = tension * bump(t, 0.51)
          const height = edge === 1 ? -0.002 : 0.005 - 0.0018 * edge ** 3
          const lift = oxford ? 0.45 : sign ? 0.91 : 1
          p.z +=
            height * lift - 0.00034 * stitch - 0.00075 * well + scale * 0.00048 * tension * edge
          if (!sign) p.z -= 0.0047 * join * join
          if (sign) p.y += shoulder * height * 1.21
          return {
            ...p,
            arc: offset,
            height: row.y,
            region: 2,
            u: 0,
            v: 0,
            paint: 0,
            shade: 1.025 - 0.145 * edge ** 5 - 0.094 * stitch - 0.18 * well - 0.043 * tension,
          }
        })
      })
    if (sign) {
      // V 领沿锁骨继续向肩后翻折。槽边保持真实宽度，越过肩顶再顺着后颈围合。
      const start = strips[strips.length - 1]
      const ring = (a: number) =>
        start.map((p, i) => {
          const offset = sign * p.arc
          const edge = Math.abs(edges[i])
          const lift = edge === 1 ? -0.003 : 0.004 - 0.0016 * edge ** 3
          return {
            ...p,
            x: sign * (0.048 + offset) * Math.cos(a),
            y: 0.828 + 0.004 * Math.sin(a) - 0.43 * offset + lift,
            z: -0.011 - (0.037 + offset) * Math.sin(a),
            height: p.height + 0.036 + 0.051 * a,
          }
        })
      const end = ring(0)
      for (let i = 1; i <= 9; i++) {
        const t = i / 9
        strips.push(
          start.map((p, j) => {
            const q = end[j]
            return {
              ...p,
              x: mix(p.x, q.x, t) + sign * 0.00065 * Math.sin(pi * t),
              y: mix(p.y, q.y, t) + 0.0018 * Math.sin(pi * t),
              z: mix(p.z, q.z, t),
              height: mix(p.height, q.height, t),
            }
          }),
        )
      }
      for (let i = 1; i <= 23; i++) strips.push(ring((i * pi) / 46))
    }
    builder.ribbon(strips, color)
  }
  if (oxford) {
    band(rows, 0)
    // 胸袋沿胸片法向起伏，边缘两道压线将口袋贴回衣身，袋口单独向外翻折。
    const cols = [
      -1, -0.98, -0.953, -0.925, -0.88, -0.78, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.78, 0.88,
      0.925, 0.953, 0.98, 1,
    ]
    const levels = [
      0, 0.018, 0.029, 0.044, 0.07, 0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.8, 0.822,
      0.834, 0.854, 0.9, 0.95, 0.96, 0.975, 0.99, 1,
    ]
    const pocket = levels.map((t) =>
      cols.map((u) => {
        const x = 0.054 + u * 0.028
        const corner = Math.max(0, Math.abs(u) - 0.72) / 0.28
        const h = 0.668 + 0.074 * t + 0.008 * corner ** 2 * (1 - t) ** 3
        const index = rows.findIndex((row) => row.y >= h)
        const a = rows[index - 1],
          b = rows[index]
        const v = (h - a.y) / (b.y - a.y)
        const pa = at(a, x),
          pb = at(b, x)
        const seam = Math.max(
          bump(Math.abs(u) - 0.953, 0.021),
          bump(t - 0.029, 0.013),
          bump(t - 0.834, 0.015),
          bump(t - 0.96, 0.009),
        )
        const edge = Math.min(1 - Math.abs(u), t, 1 - t)
        const lift = (0.0018 + 0.0014 * t ** 3) * (1 - 0.44 * seam) + 0.00042 * Math.cos(5 * u + t)
        const z = mix(pa.z, pb.z, v) + (edge <= 0 ? -0.0006 : lift)
        return {
          x,
          y: mix(pa.y, pb.y, v),
          z,
          arc: 0.028 * u,
          height: h,
          region: 0,
          u: 0,
          v: 0,
          paint: 0,
          shade: 0.985 - seam * 0.095 - (edge <= 0 ? 0.18 : 0),
        }
      }),
    )
    builder.ribbon(pocket, color)
  } else {
    const split = rows.findIndex((row) => row.y >= 0.728)
    band(rows.slice(0, split + 1), 0)
    for (const sign of sides) band(rows.slice(split - 1), sign)
  }

  // 扣子为独立回转体，外缘翻边、凹槽和两孔从侧面仍能看到厚度。
  const resin = oxford ? [224, 226, 218] : [85, 50, 27]
  for (const [k, row] of buttons.entries()) {
    const p = at(row, 0)
    const size = 0.0075
    // 扣脚伸入门襟，扣面沿所在行的切线倾斜，避免侧面露出空隙。
    const index = rows.indexOf(row)
    const lo = at(rows[Math.max(0, index - 1)], 0)
    const hi = at(rows[Math.min(rows.length - 1, index + 1)], 0)
    const pitch = bound((hi.z - lo.z) / Math.max(0.0001, hi.y - lo.y), -0.5, 0.5)
    const profile = [
      [0.001, 0.001],
      [0.007, 0.00445],
      [0.0075, 0.006],
      [0.0073, 0.008],
      [0.0066, 0.0088],
      [0.0059, 0.0088],
      [0.0052, 0.0076],
      [0.004, 0.0074],
      [0, 0.0074],
    ]
    const rings = profile.map(([r, z], i) =>
      Array.from({ length: 33 }, (_, j) => {
        const theta = (j * pi) / 16
        const x = scale * r * Math.cos(theta),
          h = scale * r * Math.sin(theta)
        return {
          x,
          y: p.y + h,
          z: p.z + z * scale + pitch * h,
          arc: x,
          height: h,
          u: 0,
          v: 0,
          paint: 0,
          region: 4,
          shade: 0.9 + 0.15 * Math.sin(theta * 5 + k) + (i === 4 ? 0.34 : 0),
        }
      }),
    )
    builder.ribbon(rings, resin)
    const angle = 0.32 + 0.37 * Math.sin(2.8 * k + 0.41)
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    for (const side of sides) {
      const dot = [0.00115, 0.00095, 0].map((r) =>
        Array.from({ length: 13 }, (_, j) => {
          const x = scale * (side * 0.27 * size * cos + r * Math.cos((j * pi) / 6))
          const h = scale * (side * 0.27 * size * sin + r * Math.sin((j * pi) / 6))
          return {
            x,
            y: p.y + h,
            z: p.z + 0.0077 * scale + pitch * h,
            arc: x,
            height: h,
            u: 0,
            v: 0,
            paint: 0,
            region: 4,
            shade: r > 0.001 ? 1.2 : 0.23,
          }
        }),
      )
      builder.ribbon(dot, resin)
    }
    // 两股扣线沿扣孔之间的弧面穿过，端部回到孔内，随扣面俯仰。
    for (const strand of sides) {
      const thread = Array.from({ length: 11 }, (_, j) => {
        const t = j / 5 - 1
        return [1, 0, -1].map((q) => {
          const across = 0.00022 * scale * (strand + q + 0.19 * Math.sin(6 * t))
          const along = 0.27 * size * t * scale
          const x = along * cos - across * sin,
            h = along * sin + across * cos
          return {
            x,
            y: p.y + h,
            z: p.z + pitch * h + scale * (0.00836 - 0.00025 * q * q - 0.0013 * t ** 6),
            arc: x,
            height: h,
            u: 0,
            v: 0,
            paint: 0,
            region: 4,
            shade: 1 - 0.28 * q * q,
          }
        })
      })
      builder.ribbon(thread, oxford ? [179, 187, 198] : [202, 173, 140])
    }
  }
}

const creaseProfile = (d: number, w: number) => bump(d, w) - 0.73 * bump(d + 1.34 * w, w * 0.87)

function drapeTee(
  p: Point,
  x: number,
  z: number,
  a: number,
  y: number,
  hem: number,
  waistSlack: number,
) {
  // 胸前的布从最高点垂下，腰窝的空量向侧缝转移。窄码只保留少量拉力纹。
  const free = bound(0.56 + 0.44 * waistSlack, 0, 1)
  const side = Math.abs(x)
  const distance = y - hem
  const front = Math.max(0, z)
  const back = Math.max(0, -z)
  const tuck = smooth(0.64, 0.94, side)
  const belly = bump(y - 0.627, 0.061)
  const pull = y - 0.666 - 0.066 * side + 0.011 * x
  // 肩袖牵引产生偏斜的浅褶，腰部折线从一侧起，在前片中途消失。
  const armFold = creaseProfile(pull, 0.01) * bump(side - 0.84, 0.21)
  const waistLine = distance - 0.053 + 0.033 * x + 0.013 * Math.sin(3 * a - 0.4)
  const stack =
    (creaseProfile(waistLine, 0.011) + 0.64 * creaseProfile(waistLine - 0.032 + 0.022 * x, 0.014)) *
    (0.37 + 0.6 * bump(x - 0.56, 0.55)) *
    smooth(0.012, 0.039, distance)
  const hanging =
    creaseProfile(side - 0.53 + 0.93 * (y - 0.61) + 0.035 * x, 0.092) * bump(y - 0.638, 0.063)
  const relief =
    (0.0023 * armFold + free * (0.005 * stack + 0.0031 * hanging)) * smooth(0.76, 0.72, y)
  // 腋窝向胸片延伸的斜褶在袖缝内侧最深，绕过胸点后自然消散。
  const seamPull = side - 0.754 - 1.75 * (y - 0.704) - 0.019 * x
  const tension = creaseProfile(seamPull, 0.062) * bump(y - 0.694, 0.049)
  const tuckFold = creaseProfile(side - 0.861 + 0.82 * (y - 0.703), 0.054) * bump(y - 0.708, 0.034)
  const wrinkle = (0.0022 + 0.0018 * free) * (tension + 0.75 * tuckFold) * smooth(0.756, 0.721, y)
  p.z += z * wrinkle
  p.x += x * wrinkle * 0.48
  p.y -= wrinkle * 0.45
  p.shade *= 1 + 16 * wrinkle
  p.x += x * (0.0024 * free * belly + relief * 0.68)
  p.z += z * relief + (0.0015 + 0.0042 * free) * belly * front * front
  p.y -= free * (0.0027 * stack + 0.00165 * hanging) + 0.0016 * tuck * armFold
  p.shade *= 1 + 17 * relief - 0.071 * bump(distance - 0.009, 0.0019)
  // 后片越过裤腰，底边内折，不向后翘起。
  p.z -= (0.0046 * bump(distance - 0.014, 0.046) - 0.0007 * bump(distance, 0.009)) * back * back
  p.z += 0.0024 * back * back * bump(y - 0.573, 0.053)
  p.y += 0.005 * back * back * bump(distance, 0.037)
}

// 衣身与袖山按同一条锁骨斜线、三角肌弧面收束。沿截面半径移动现有顶点，
// 保留两片独立的纹理坐标和腋下余量。肩端的横向半径由袖子的厚度决定。
function shapeShoulder(
  p: Point,
  sh: number,
  male: boolean,
  tee: boolean,
  knit: boolean,
  sleeve = false,
) {
  const x = Math.abs(p.x)
  if (p.y < 0.739 || x < 0.042) return
  const apex = sh - 0.016
  const run = Math.max(0.048, sh - 0.04)
  const along = (x - 0.04) / run
  const padding = knit ? 0.005 : tee ? 0 : 0.0025
  const roof = 0.828 + padding + 0.002 * Number(male) - 0.024 * along
  const center = 0.751
  const dy = p.y - center
  const dz = p.z + 0.009
  const cap = Math.max(0, x - apex)
  const width = tee ? 0.038 : knit ? 0.052 : 0.044
  const depth =
    (tee ? 0.033 : knit ? 0.043 : 0.039) +
    0.0018 * Number(male) +
    0.01 * (1 - smooth(0.18, 0.96, along))
  const radius = Math.hypot(cap / width, dy / (roof - center), dz / depth)
  const amount =
    smooth(0.042, Math.min(0.081, sh - 0.025), x) *
    smooth(0.741, 0.793, p.y) *
    smooth(0.52, 0.88, radius)
  if (!amount) return
  // 两片在肩缝处换到外层，给相交的三角面留出深度，避免高光和花纹呈锯齿。
  const inside = (sleeve ? -1 : 1) * (x - sh + 0.02)
  const bias = 0.056 * smooth(-0.002, 0.016, inside)
  const scale = ((1 - bias) / radius - 1) * amount * 0.93
  p.y += dy * scale
  p.z += dz * scale
  p.x += Math.sign(p.x) * cap * scale
}

// 包口以下独立测量宽高与横截面。提手的最高点与 pose.ts 中掌心的握持位置一致。
function makeBag(builder: ReturnType<typeof meshBuilder>, f: Figure, g: Garment, c?: Cloth) {
  const tote = patternOf(g) === '托特包'
  const flap = !tote && !g.photo && g.asset === 10
  const sample = c && bagBody(c.raw)
  const start = sample?.start ?? 0.41
  const color = sample?.tone ?? colors[g.color] ?? [114, 59, 42]
  const x = f.reach + 0.014, z = 0.03
  const w = tote ? 0.093 : 0.068
  const height = c ? 2 * w * bound((1 - start) / c.aspect, 0.44, 1.05) : tote ? 0.126 : 0.08
  const handleHeight = bound((2 * w * start) / (c?.aspect ?? 1), 0.043, 0.113)
  const top = 0.432 - handleHeight
  const rows: Section[] = []
  const count = 58
  // 顶底封口，前片与侧褶共用连续环。用邻行中值抑制抠图边缘的毛刺。
  for (let i = 0; i <= count; i++) {
    const t = i / count
    const y = top - height * (1 - t)
    let span = tote ? mix(0.8, 1, t) : 1 - 0.21 * t * t
    if (c) {
      const v = mix(0.966, start + 0.026, t)
      const widths = [-0.02, 0, 0.02].map((d) => {
        const row = c.at(v + d)
        return row.right - row.left
      })
      span = bound(widths.sort((a, b) => a - b)[1], 0.55, 1)
    }
    const bevel = 1 - 0.046 * (t ** 26 + (1 - t) ** 26)
    const depth = (tote ? 0.032 : 0.026) * (1 - 0.58 * t ** 1.55) * bevel
    rows.push([y, w * span * bevel, depth, x, z])
  }
  rows.unshift([top - height - 0.001, 0, 0, x, z])
  rows.push([top + 0.001, 0, 0, x, z])
  const round = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v))
  builder.loft(rows, color, (p, dx, dz, _a, _t, [rx, rz]) => {
    const t = bound((top - p.y) / height, 0, 1)
    const side = round(dx)
    const gusset = bump(dz, 0.24) * smooth(0.94, 0.18, t)
    p.x = x + side * rx * (1 - 0.078 * gusset)
    p.z = z + round(dz) * rz
    p.v = bound(start + (1 - start) * t, start + 0.009, 0.978)
    p.u = 0.5 + (p.x - x) * 0.49 / w
    p.paint = c ? smooth(0.04, 0.5, dz) * smooth(0, 0.45, rx / w) : 0
    p.shade = 1 - 0.29 * gusset - 0.16 * t ** 26
    if (flap && dz > 0) {
      // 翻盖边线与正面单品照片的圆角重合，沿边压出皮面厚度和滚边阴影。
      const d = Math.max(Math.abs((p.x - x) / w) - 0.48, 0) / 0.32
      const edge = Math.hypot(d, Math.max(0, t - 0.34) / 0.225) - 1
      p.z += 0.0026 * smooth(0.07, -0.05, edge) + 0.0008 * bump(edge + 0.06, 0.07)
      p.shade *= 1 - 0.32 * bump(edge - 0.04, 0.085) + 0.17 * bump(edge + 0.06, 0.052)
    }
  }, 104, 0, 1)

  // 沿弧线法截面扫出皮带，顶点连续穿过掌心。手提包一根，托特包前后各一根。
  const radius = tote ? 0.0052 : 0.00215
  const half = tote ? w * 0.42 : w * 0.626
  const root = top + (flap ? 0.006 : -0.001)
  for (const depth of tote ? [-0.012, 0.012] : [0]) {
    const strap = Array.from({ length: 73 }, (_, i) => {
      const angle = (i / 72 - 0.5) * pi
      const s = Math.sin(angle), h = Math.cos(angle)
      const length = Math.hypot(half * h, (0.432 - root) * s)
      return Array.from({ length: 17 }, (_, j) => {
        const b = j * pi / 8
        const offset = radius * Math.cos(b)
        return {
          x: x + half * s + offset * (0.432 - root) * s / length,
          y: root + (0.432 - root) * h + offset * half * h / length,
          z: z + depth + Math.sin(b) * 0.00255,
          u: 0, v: 0, paint: 0,
          shade: 0.91 - 0.24 * Math.cos(b) ** 8,
        }
      })
    })
    builder.ribbon(strap, color)
  }
  if (flap) for (const sign of sides) {
    const ring = Array.from({ length: 25 }, (_, i) => {
      const a = pi * i / 12
      return Array.from({ length: 11 }, (_, j) => {
        const b = pi * j / 5
        const r = 0.0031 + 0.00094 * Math.cos(b)
        return {
          x: x + sign * half + r * Math.sin(a), y: top + 0.003 + r * Math.cos(a),
          z: z + 0.00094 * Math.sin(b), u: 0, v: 0, paint: 0, shade: 1,
        }
      })
    })
    builder.ribbon(ring, [209, 161, 80])
  }
}

export function tailor(f: Figure, g: Garment, c?: Cloth, underCoat = false) {
  const builder = meshBuilder(g.slot, c?.raw)
  const { loft, oval, finish, size } = builder
  let sleeveOffset: number | undefined
  const { sh, ch, cd, wa, wd, hip, hd, crotch, arm, leg } = f
  const color = c?.tone ?? colors[g.color] ?? [137, 154, 140]
  const pattern = patternOf(g)
  const { ease: gap } = garmentFit(f, g)
  const excess = bound((gap.chest - 10) / 16, -1, 1)
  const waistSlack = bound((gap.waist - 15) / 22, -1, 1)
  const seatSlack = bound((gap.hip - 8) / 18, -1, 1)
  const drop = bound(((gap.shoulder - 2) / f.height) * 0.28, 0, 0.012)
  const length = bound(-gap.height / f.height, -0.15, 0.15)
  const shape = c ? bound(c.cuffs / c.bust, 0.55, 1.6) : 1
  const volume = c ? bound((c.aspect - 0.75) * 0.03, -0.006, 0.014) : 0
  const skirt = pattern === '半身裙',
    dress = g.slot === '连衣裙',
    coat = g.slot === '外套'
  if (g.slot === '上衣' || dress || coat || skirt) {
    const sleeveless = pattern.includes('无袖')
    const short = pattern.startsWith('短袖') || pattern === '短款连衣裙'
    const cardigan = /开衫/.test(g.name)
    const shirt = g.slot === '上衣' && /衬衫/.test(g.name)
    const knit = g.slot === '上衣' && !g.photo && (g.asset === 0 || g.asset === 2)
    const cable = knit && g.asset === 0
    const oxford = shirt && !g.photo && g.asset === 1
    const gathered = squareDress(g)
    const crew = dress || (g.slot === '上衣' && !shirt && (cable || !cardigan))
    const front: FrontRow[] = []
    const top = g.slot === '上衣'
    const frame = f.male ? 1 : 0
    const tee = top && short && !shirt && !knit
    const cut = tee && c ? createTee(c) : undefined
    const block = tee ? torsoBlock(f, cut, gap, underCoat) : undefined
    const ease = underCoat ? -0.002 : shirt ? 0.0035 : short ? 0.001 : 0
    const loose = coat
      ? 0.023
      : Math.max(
          0.004,
          (dress || skirt ? 0.008 : 0.006 + volume * 0.29 + ease) +
            excess * (excess > 0 ? 0.011 : 0.0037),
        )
    const chest = Math.max(ch, wa * 0.94) + loose
    // 宽肩、窄胸的量体组合仍要给袖山留出缝合区，避免抬肩后腋下裂开。
    const armhole = top && !sleeveless ? Math.max(0, arm(0.724) - 0.022 - chest) : 0
    const taper = c && !coat && !dress ? bound((c.waist / c.bust - 1) * 0.018, -0.006, 0.007) : 0
    const waist =
      block?.waist ??
      Math.max(
        wa + Math.max(0.004, loose + (dress ? 0.002 : 0.004) + 0.007 * waistSlack),
        coat ? ch + 0.021 : dress ? wa + 0.01 : ch * (shirt ? 0.888 : 0.843) + loose + taper,
      )
    const bustDepth = Math.max(cd + 0.001, cd + loose - (top ? 0.005 : 0.002))
    // 胸围控制胸片，腰围决定腰节，侧缝只保留从胸片到腰节之间的必要余量。
    const waistDepth =
      block?.waistDepth ??
      Math.max(
        wd + Math.max(0.003, loose + (top ? 0.002 : 0.004) + 0.006 * waistSlack),
        bustDepth * (dress ? 0.81 : shirt ? 0.883 : 0.866),
      )
    const baseHem = skirt
      ? 0.188
      : dress
      ? pattern === '短款连衣裙'
        ? 0.391
        : bound(0.143 + ((c?.aspect ?? 0.5) - 0.5) * 0.22, 0.089, 0.235)
      : coat
      ? pattern === '长外套'
        ? 0.32
        : 0.455
      : bound((shirt ? 0.495 : short ? 0.507 : 0.527) + volume * 0.82, 0.495, 0.541)
    const hem = coat
      ? baseHem
      : bound(
          baseHem + (dress || skirt ? 0.48 : 0.22) * length - 0.012 * (skirt ? seatSlack : excess),
          0.072,
          knit ? 0.548 : 0.552,
        )
    const flare = hip + bound((shape - 0.8) * 0.084, 0.035, 0.074) + 0.014 * seatSlack
    const pleated = skirt && /褶/.test(g.name)
    const stripes = c?.striped && g.slot === '上衣'
    // 平铺图上端含正背两圈领边，横条纹从领下起样。用同一空间高度对齐袖片和衣身。
    const stripeUV = (p: Point, level = p.y) => {
      p.u = 0.5 + bound(p.x * 1.46, -0.19, 0.19)
      // 下摆最后一条纹跟裁片一道起伏，中部横条与袖口保持同高。
      const end = bound((hem + 0.063 - level) / 0.063, 0, 1)
      p.v = bound(0.164 + (0.818 * (0.846 - mix(p.y, level, end))) / (0.846 - hem), 0.155, 0.984)
      p.paint = 1
    }
    const body: Section[] = []
    if (skirt || dress) {
      body.push(
        [hem, flare, hd + 0.051],
        [hem + 0.008, flare - 0.001, hd + 0.05],
        [mix(hem, 0.514, 0.57), hip + 0.031, hd + 0.026],
        [
          0.516,
          Math.max(hip + 0.015 + 0.007 * seatSlack, wa * 0.92),
          Math.max(hd + 0.015 + 0.006 * seatSlack, wd * 0.92),
          0,
          -0.004,
        ],
        [0.552, Math.max(hip + 0.009, wa + 0.008), Math.max(hd + 0.009, wd + 0.008)],
        [0.6, wa + 0.012, wd + 0.012],
        [0.608, wa + 0.009, wd + 0.01],
      )
      if (skirt) body.push([0.626, wa + 0.009, wd + 0.01])
    } else if (coat) {
      // 外套的后片包住裙褶，曲线分段从臀部向下放量，不在腰下堆出横向台阶。
      const seat = Math.max(hip + 0.032, waist + 0.008)
      const seatDepth = Math.max(hd + 0.03, waistDepth + 0.008)
      const extra = Math.max(0, 0.52 - hem) * 0.16
      body.push(
        [hem, seat + extra, seatDepth + 0.69 * extra],
        [0.515, seat, seatDepth, 0, -0.003],
        [0.561, mix(waist, seat, 0.65), mix(waistDepth, seatDepth, 0.67), 0, -0.002],
        [0.61, waist, waistDepth],
      )
    } else {
      const bottom =
        block?.bottom ??
        Math.max(hip + (knit ? 0.002 : 0.009) + 0.009 * Math.max(0, seatSlack), waist + 0.005)
      const depth =
        block?.depth ??
        Math.max(hd + (knit ? 0.004 : 0.011) + 0.007 * Math.max(0, seatSlack), waistDepth + 0.005)
      body.push(
        [hem, bottom, depth, 0, -0.002],
        [hem + 0.021, bottom, depth, 0, -0.002],
        ...(knit
          ? ([
              [hem + 0.029, bottom, depth, 0, -0.002],
              [hem + 0.039, bottom + 0.001, depth + 0.001, 0, -0.002],
            ] as Section[])
          : []),
        [
          knit ? 0.596 : 0.578,
          mix(waist, bottom, tee ? 0.49 : 0.36),
          mix(waistDepth, depth, tee ? 0.47 : 0.38),
          0,
          -0.001,
        ],
        [0.612, waist + 0.001, waistDepth + 0.001],
      )
    }
    if (!skirt) {
      if (block) body.push(...block.ribs)
      else
        body.push(
          [0.638, waist, waistDepth],
          [0.695, mix(waist, chest, 0.72), mix(waistDepth, bustDepth, 0.81), 0, 0.002],
          [0.734, chest, bustDepth, 0, 0.003],
          [0.765, mix(chest, sh + loose, 0.15), bustDepth - 0.004, 0, 0.002],
          [0.788, mix(chest, sh + loose, 0.5), mix(bustDepth, 0.051 + loose, 0.5)],
          [0.808, sh * 0.93 + loose * 0.7, 0.052 + loose * 0.85],
          [0.825, sh * 0.855 + loose * 0.55, 0.046 + loose * 0.8],
          [0.838, sh * 0.605 + loose * 0.65, 0.041 + loose * 0.66],
        )
      body.push(
        ...(crew
          ? binding.map((_, i): Section => [0.84 + i * 0.001, 0.048, 0.04])
          : ([
              [0.844, 0.041 + (coat ? 0.014 : 0), 0.039 + (coat ? 0.01 : 0)],
              [0.849, 0.034 + (coat ? 0.012 : 0), 0.037 + (coat ? 0.01 : 0)],
            ] as Section[])),
      )
    }
    const upper = body[body.length - 1][0]
    loft(
      body,
      color,
      (p, x, z, a, t) => {
        const y = p.y
        const twirl = (skirt || dress) && y < 0.6 ? bound((0.61 - y) / (0.62 - hem), 0, 1) : 0
        fold(p, x, z, a, 0.00075 + twirl * (pleated ? 0.007 : 0.003))
        if (dress || skirt) {
          // 裙摆按垂直布褶展开，侧缝保持完整的弧线。
          const pleat =
            (pleated ? 0.011 : 0.0055) *
            twirl *
            Math.sin(a * (pleated ? 24 : 15) + 0.57 * Math.sin(a * 7))
          p.x += x * pleat
          p.z += z * pleat
        }
        if (!skirt) {
          // 降低后领至颈根，保留肩端的承托，避免衣身和袖山构成两级台阶。
          p.y -= (coat ? 0.009 : 0.013) * bump(y - 0.842, 0.053)
          p.y += 0.007 * Math.max(0, -z) * bump(y - 0.849, 0.023)
          p.z += (dress || cardigan ? 0.004 : 0.0015) * Math.max(0, z) * bump(y - 0.72, 0.052)
          if (top) {
            // 颈椎在胸腔中轴后方。上背和锁骨各自收量，袖笼从腋下向肩端缓慢倾斜。
            const shoulder = bump(y - 0.808, 0.032)
            const base = bound((y - 0.751) / 0.093, 0, 1)
            const reach = Math.abs(x)
            p.z -= base * (0.0105 - 0.0015 * frame) + z * (0.0055 * shoulder + 0.003 * base)
            p.x += x * (armhole * reach ** 3 * bump(y - 0.724, 0.051) - 0.007 * shoulder)
            p.y -= reach * reach * 0.0052 * shoulder
            if (tee) {
              // 衣片从领座向肩峰落下，保留颈侧斜方肌的高度。
              // 后背向领座单调上升，接近后颈时在包边外侧留足折边厚度。
              const nape = smooth(0.807, 0.838, y) * smooth(0.66, 1, -z)
              p.y -= 0.0044 * nape
              p.z -= 0.0036 * frame * nape
              const slope = bound((Math.abs(p.x) - 0.036) / (sh - 0.028), 0, 1)
              p.y -= 0.0046 * slope * bump(y - 0.82, 0.031)
            }
            // 后领根承托于斜方肌上，侧看时覆盖颈肩转折处。
            if (shirt && y > 0.79)
              p.y += 0.0023 * bump(p.z + 0.022, 0.016) * bump(Math.abs(p.x) - 0.052, 0.021)
            if (crew && y > 0.81)
              p.y +=
                0.0034 *
                frame *
                bump(y - 0.838, 0.012) *
                bump(p.z + 0.018, 0.015) *
                bump(Math.abs(p.x) - 0.054, 0.026)
            // 胸片在两侧承托点间平顺过渡，背部省道向肩胛方向结束。
            const chestPanel = bump(y - 0.72, 0.048) * bump(Math.abs(p.x) - ch * 0.445, ch * 0.394)
            const dart = bump(y - 0.651, 0.082) * bump(Math.abs(p.x) - wa * 0.53, 0.022)
            p.z +=
              Math.max(0, z) * (0.006 - 0.0039 * frame) * chestPanel +
              Math.max(0, -z) * 0.0025 * dart
          }
        }
        p.y += 0.003 * twirl * Math.sin(a * 8)
        const gravity = bound((0.7 - y) / 0.12, 0, 1) * bound((y - hem) / 0.038, 0, 1)
        const wave =
          0.001 * Math.sin(128 * y + 4 * Math.sin(3 * a) + 0.65 * Math.sin(a * 9)) * gravity
        const waistFold = wave * (0.32 + 0.68 * Math.abs(x)) * (coat ? 0.32 : 1)
        p.x += x * waistFold
        p.z += z * waistFold
        if (!coat && !dress && !skirt) {
          const hemWave =
            (knit ? 0.0026 : 0.0034) * Math.sin(3 * a + 0.4) +
            0.0016 * Math.cos(5 * a + 0.15) +
            (shirt ? 0.003 : short ? 0.0028 : 0) * Math.sin(2 * a - 0.85)
          p.y +=
            (hemWave + (shirt ? 0.021 * x ** 4 - 0.003 * z ** 2 : 0.005 * x * x)) *
            bump(y - hem, 0.046)
        }
        if (!skirt) {
          const neck = crew
            ? 0.024 * Math.max(0, z) ** 1.55 * bound((y - 0.744) / 0.095, 0, 1)
            : (cardigan ? 0.034 : dress ? 0.033 : shirt ? 0.017 : 0.025) *
              Math.max(0, z) ** (dress ? 1.5 : 3) *
              bound((y - 0.715) / 0.124, 0, 1)
          p.y -= neck
          p.z += neck * 0.43
          const inner = bound((y - 0.844) / 0.005, 0, 1)
          if (!crew && !coat) {
            p.z *= 1 - 0.31 * inner
            p.x *= 1 - 0.19 * inner
            p.y -= 0.002 * inner
          }
        }
        if (coat) {
          const opening = 0.023 + 0.033 * bump(y - 0.84, 0.075) + 0.008 * bump(y - hem, 0.08)
          p.x += Math.sign(x) * opening * Math.max(0, z) ** 3
          p.z += 0.004 * Math.max(0, z) ** 5
        }
        if (top && !sleeveless && !underCoat) shapeShoulder(p, sh, f.male, tee, knit)
        const v = (upper - y) / (upper - hem)
        const bodySpan = skirt
          ? 1
          : dress
          ? mix(1, sleeveless ? 0.94 : 0.64, bound((y - 0.65) / 0.121, 0, 1))
          : coat
          ? 0.69
          : sleeveless
          ? 0.94
          : 0.63
        const fraction = skirt || short ? 0.968 : 0.922
        printAt(p, c, x, z, dress ? 0.105 + 0.861 * v : v * fraction, bodySpan)
        // 衬衫的翻领由独立布片生成，衣身只保留原图的门襟。
        if (shirt) {
          if (oxford) p.paint *= 0.4
          p.paint *= 1 - bound((y - 0.763) / 0.019, 0, 1)
          if (oxford && z > 0) {
            p.paint *= bound((Math.abs(p.x) - 0.009) / 0.008, 0, 1)
            p.paint *= 1 - bump(p.x - 0.054, 0.04) * bump(y - 0.704, 0.06)
          }
          if (!oxford && z > 0.45) {
            const seam = bump(Math.abs(p.x) - 0.011, 0.0036)
            p.z += 0.0019 * seam + 0.0012 * bump(p.x, 0.012)
          }
        }
        // 胸前图案按原图像素等比展开，靠近腋下才压缩。不能按每行总宽度映射，否则袖口会拉扯图案。
        if (g.slot === '上衣' && c && z > 0.15) {
          const width = short || sleeveless ? bound(c.cuffs, 0.45, 0.98) : 0.6
          const radius = width * (short ? 0.46 : 0.395)
          const offset = (Math.abs(p.x) * fraction) / ((upper - hem) * c.aspect)
          const margin = radius * 0.45
          const d =
            offset <= radius - margin
              ? offset
              : radius - margin * Math.exp(-(offset - radius + margin) / margin)
          const centerU = 0.5 + Math.sign(p.x) * d
          const edgeU = bound(centerU, c.at(p.v).left + 0.05, c.at(p.v).right - 0.05)
          p.u = mix(p.u, mix(edgeU, centerU, bound(v * 6, 0, 1)), edge(z - 0.15))
          p.paint *= bound((1 - Math.abs(x)) * 6 + 0.3, 0, 1)
          // 平铺衣服的肩缝常紧靠透明背景，把边缘过渡到布料底色，防止尖角拉丝。
          if (!c.striped)
            p.paint *=
              1 - bound((y - 0.788) / 0.029, 0, 1) * bound((Math.abs(p.x) - 0.036) / 0.029, 0, 1)
        }
        p.shade = (t < 0.032 ? (dress || skirt ? 0.95 : 0.9) : 1) * (skirt && y > 0.604 ? 0.88 : 1)
        p.shade *= 1 - 0.075 * bump(y - 0.819, 0.023) * bump(x, 0.59)
        if (!skirt && !coat && !crew) {
          // 沿领口加厚一圈，在颈部和衣身之间形成可从侧面看见的包边。
          const rib = bump(y - 0.844, 0.0048)
          p.z += z * 0.0019 * rib
          p.x += x * 0.0019 * rib
          if (!shirt) p.shade *= 1 - 0.16 * bump(y - 0.838, 0.0038) + 0.042 * rib
        }
        if (shirt && z > 0.5) {
          // 照片的门襟在折领下结束，用同色明线收口。
          const top = bound((y - 0.74) / 0.027, 0, 1)
          p.shade *= 1 - 0.063 * top * bump(Math.abs(p.x) - 0.011, 0.0032)
          p.shade *= 1 - 0.061 * top * bump(p.x + 0.002, 0.007)
        }
        if (stripes && !cut) {
          stripeUV(p, y)
          if (y >= 0.844) {
            p.paint = 0
            p.shade *= 0.32
          }
        }
        if (cardigan && !cable && z > 0.04 && y > 0.738) {
          // 让针织门襟隆起，领口内侧保留打底面料的本色，避免把平铺时的后领印在胸前。
          const seam = Math.abs(p.x) - Math.max(0, (y - 0.74) * 0.389)
          const w = bound((y - 0.738) / 0.013, 0, 1)
          p.z += w * (0.0035 * bump(seam, 0.008) - 0.003 * bound(-seam / 0.014, 0, 1))
          p.paint *= 1 - w * bound(-seam / 0.004, 0, 1)
          p.shade *= 1 + w * (0.067 * bump(seam, 0.009) - 0.115 * bump(seam + 0.006, 0.003))
        }
        if (!skirt && !dress && !coat) {
          // 衣腰堆量从侧缝向里衰减，领口和前襟处保持平整。
          const pull = Math.sin(161 * (y - 0.31 * p.x * p.x) + Math.sin(7 * a) + 3 * p.x)
          const pinch = bump(y - 0.599, 0.044) * bump(Math.abs(x) - 0.73, 0.29)
          p.z += 0.0019 * pull * pinch * z
          p.shade *= 1 + 0.034 * pull * pinch
        }
        p.shade *= 1 - 0.18 * bump(Math.abs(x) - 0.941, 0.16) * bump(y - 0.699, 0.087)
        if (coat) {
          p.shade *= 1 - 0.16 * bump(Math.abs(x) - 0.115, 0.06)
          if (z > 0 && c) {
            // 门襟按衣长与照片比例选取两片前幅，避开平铺图中腋下的背景和袖子。
            const width = bound(c.aspect * (upper - hem), 0.24, 0.37)
            const offset = (Math.abs(p.x) - 0.025) / width
            const limit = 0.166 + 0.147 * bound((v - 0.39) / 0.22, 0, 1)
            p.u = 0.5 + Math.sign(x) * bound(offset, 0.018, limit)
            p.paint *= bound((limit + 0.064 - offset) / 0.095, 0, 1)
          }
        }
        if (!dress && !coat && !skirt) {
          p.x *= 1 - 0.021 * bump(y - hem, 0.012)
          p.z *= 1 - 0.034 * bump(y - hem, 0.021)
          // 腋下斜向拉力与衣腰的压缩褶独立变化，前襟中线保留厚度。
          const hold = shirt || cable ? 1 - bump(p.x, 0.022) : 1
          const waist = bump(y - hem - 0.065, 0.044)
          const tension = bump(y - 0.678 - 0.038 * Math.abs(x), 0.055)
          const ripple = Math.sin(144 * y + 2.8 * x + 2 * Math.cos(5 * a))
          const wrinkle = Math.sin(113 * y - 8 * Math.abs(x) + 1.25 * Math.sin(a * 8))
          const bias = 0.0021 * waist * ripple + 0.0018 * tension * wrinkle * x * x
          // 衬衫的重量从肩省向下传递。侧缝承受斜向张力，前后片保留不对称的纵向松量。
          let lift = hold * (knit ? 1 : 0.48) * bias
          const slack = mix(waistSlack, excess, bound((y - 0.635) / 0.072, 0, 1))
          const hanging = Math.sin(a * 13 + 1.7 * Math.sin(5 * a) + 0.7 * Math.sin(21 * y + 3 * x))
          const drape = hold * Math.max(0, slack) * bump(y - 0.643, 0.097)
          lift += (tee ? 0.0011 : 0.004) * drape * hanging
          p.y -=
            (tee ? 0.00029 : 0.004) * drape * hanging +
            (tee ? 0.004 : 0.011) * slack * bump(y - hem, 0.052) * z * z
          if (shirt || short) {
            const foldX =
              Math.abs(p.x) - 0.064 - 0.055 * (y - 0.64) - 0.002 * Math.sin(y * 26 + 3 * x)
            const gather =
              (bump(foldX, 0.012) - 0.82 * bump(foldX + 0.013, 0.009)) * bump(y - 0.608, 0.087)
            const pull = y - 0.641 - 0.089 * Math.abs(x) + 0.013 * x
            const tensionFold =
              (bump(pull, 0.012) - 0.77 * bump(pull + 0.013, 0.009)) *
              bump(Math.abs(x) - 0.71, 0.32)
            const hemFold =
              Math.sin(13 * a + 0.45 * Math.sin(35 * y + 4 * a)) * bump(y - hem - 0.019, 0.061)
            const amount = (shirt ? 0.81 : 0.63) * (underCoat ? 0.58 : 1)
            const folds =
              hold * amount * (0.0037 * gather + 0.0027 * tensionFold + 0.0018 * hemFold)
            lift += folds
            p.shade *= 1 + 14 * folds - 0.086 * bump(y - hem - 0.012, 0.0034)
          }
          if (knit && !underCoat) {
            // 厚针织从肩下垂到罗纹腰头。竖向松量遇到腰头后在两侧向斜下方堆积。
            const h = y - hem
            const side = Math.abs(x)
            const excess = bump(h - 0.111, 0.076) * hold
            const fall = Math.sin(
              13 * a + 0.6 * Math.sin(4 * a + 2.3 * h) + 0.6 * Math.sin(26 * h + 3 * x),
            )
            const trough = h - 0.065 - 0.026 * (side - 0.5) + 0.013 * x + 0.006 * Math.sin(6 * a)
            const collect = (bump(trough, 0.012) - 0.69 * bump(trough - 0.012, 0.011)) * side
            const apron = (1 + 0.36 * Math.sin(11 * a + 2 * x)) * bump(h - 0.046, 0.021)
            lift += excess * (0.0039 + 0.0022 * fall) + hold * (0.0033 * collect + 0.0021 * apron)
            p.y -= hold * (0.0042 * apron + 0.0031 * fall * excess)
            p.shade *= 1 + 0.064 * collect + 0.032 * fall * excess
          }
          lift *= tee ? 0.78 + 0.18 * slack : 1 + 0.54 * slack
          p.x += x * lift
          p.z += z * lift
          if (knit) {
            p.paint = 0
            const above = y - hem
            const rib = above < 0.03
            const rolled = bump(above - 0.045, 0.017)
            const relief = (rib ? -0.0014 : 0.0006) + 0.0016 * rolled * (1 + 0.42 * Math.sin(9 * a))
            p.x += x * relief
            p.z += z * relief
            // 后片从腰头缓慢收至腰节，避免压在罗纹上方的余量翻成向外的硬边。
            if (z < 0) {
              const pull = bound(
                (Math.max(hd + 0.004, waistDepth + 0.005) - waistDepth) * 0.34,
                0.002,
                0.008,
              )
              const back = Math.max(0, -z) ** 2
              p.z +=
                back * (pull * bump(above - 0.045, 0.025) + 0.0018 * bump(above - 0.034, 0.009))
              p.y += back * 0.0025 * bump(above - 0.046, 0.024)
            }
            if (rib) {
              p.region = 2
              p.shade *= 0.98 - 0.085 * bump(above - 0.029, 0.003)
            }
            if (cable && (z > 0 || (y >= 0.838 && z > -0.46))) {
              const seam = Math.abs(p.x) - neckline(y)
              if (seam < 0) {
                p.region = 3
                p.dye = [249, 247, 243]
                p.z -= 0.0028 * Math.min(1, -seam / 0.014)
              }
              p.shade *= 1 - 0.16 * bump(seam, 0.013)
            }
          }
          if ((cable || oxford) && z > 0) {
            if (front.at(-1)?.y !== y) front.push({ y, points: [] })
            front[front.length - 1].points.push(p)
          }
        }
        if (tee && y < 0.76 && !underCoat) drapeTee(p, x, z, a, y, hem, waistSlack)
        if (cut && stripes && y <= 0.84) {
          // 领下到腰部依照净前片取样。条纹只随大褶和下摆弯曲，不逐点跟随法线噪声。
          const fall = bound((y - hem) / 0.055, 0, 1)
          const drape = 0.0025 * z * z * (bump(y - 0.72, 0.047) - 0.83 * bump(y - 0.604, 0.052))
          const h = mix(y, p.y, fall * (0.72 + 0.28 * smooth(0.69, 0.77, y))) + drape * fall
          // 后领缺少独立照片，延续同侧肩片的横条。按展开弧长区分后中缝的两列顶点，
          // 避免纹理插值越过平铺图中间的领圈。
          const shoulderSide = (p.arc ?? x) < 0 ? -1 : 1
          const backYoke = smooth(0.762, 0.798, h) * smooth(0.25, 0.71, -z)
          const column = mix(x, shoulderSide * (0.731 + 0.142 * Math.abs(x)), backYoke)
          Object.assign(p, cut.body(column, z, (0.807 - h) / (0.807 - hem)))
          p.v -= shoulderSide * cut.backOffset * backYoke * smooth(0.63, 0, Math.abs(x))
          p.paint = 1
        }
        if (gathered) {
          squareNeck(p, x, z, y, sh, f.male)
          // 风衣内的肩背抽褶受压，保留方领边缘和前胸轮廓。
          if (underCoat && z < 0) {
            const press = 0.007 * bump(y - 0.81, 0.026) * bound(-z * 4, 0, 1)
            p.x -= x * press
            p.z -= z * press
          }
        } else if (crew && y >= 0.84) bindCrewNeck(p, x, z, y, frame, knit, cable, cut?.collar)
      },
      gathered ? 192 : knit ? 136 : tee ? 116 : oxford ? 96 : 80,
      coat ? 0.11 : 0,
      gathered ? 307 : knit ? 234 : tee ? 236 : oxford ? 203 : 155,
    )
    if (cable || oxford) closure(builder, front, color, oxford)
    if (shirt) {
      // 领座埋在翻领下，前端接住门襟，向后沿颈根上抬。
      loft(
        [
          [0.805, 0.04, 0.052, 0, -0.01],
          [0.814, 0.038, 0.045, 0, -0.01],
          [0.823, 0.036, 0.037, 0, -0.01],
          [0.825, 0.031, 0.032, 0, -0.01],
        ],
        color,
        (p, x, z, _a, t) => {
          p.y += 0.013 * (1 - Math.max(0, z) ** 3)
          p.z += 0.013 * Math.max(0, -z) * (1 - t)
          const { radius, center, height } = neckAt(z, frame, true)
          const wrap = bound((t - 0.46) / 0.54, 0, 1)
          p.x = mix(p.x, x * (radius - 0.001), wrap)
          p.y = mix(p.y, height - 0.0027, wrap)
          p.z = mix(p.z, center + z * (radius - 0.001), wrap)
          p.shade = 0.89 - 0.16 * wrap
        },
        52,
      )
      // 外翻衣领绕过后颈，在门襟两侧各形成一个领尖，顶边向内卷折。
      loft(
        [
          [0.777, 0.059, 0.054],
          [0.7785, 0.059, 0.054],
          [0.78, 0.059, 0.054],
          [0.784, 0.059, 0.055],
          [0.824, 0.046, 0.049],
          [0.848, 0.038, 0.045],
          [0.8495, 0.0365, 0.044],
          [0.851, 0.035, 0.042],
          [0.8525, 0.033, 0.04],
          [0.854, 0.031, 0.038],
        ],
        color,
        (p, x, z, _a) => {
          const edge = bound((0.78 - p.y) / 0.003, 0, 1)
          const t = bound((p.y - 0.78) / 0.074, 0, 1)
          const front = Math.max(0, z)
          const side = Math.abs(x)
          const tip = z > 0 ? Math.min(side / 0.57, (1 - side) / 0.43) : 0
          const lower = 0.822 - 0.009 * front ** 4 - 0.043 * tip
          const upper = 0.8425 - 0.0175 * front ** 3
          p.y = mix(lower, upper, t) - 0.003 * bound((t - 0.96) / 0.04, 0, 1)
          // 两片翻领在领座相交，沿前中线逐渐张开，胸口留出门襟的位置。
          p.x -= Math.sign(x) * (0.00132 + 0.00137 * bound(t / 0.54, 0, 1)) * front ** 10
          // 领尖随胸深抬起，侧颈处贴回后领，避免宽松的前片遮掉折领。
          const room = bound((bustDepth - 0.078) * 0.62, -0.003, 0.019)
          p.z +=
            ((0.004 + room) * front + 0.022 * tip) * (1 - t) + 0.0015 * front * Math.sin(pi * t)
          p.z -= 0.0095 * t + 0.0017 * (1 - t)
          // 折边落到前片，预留约一层厚衬的空间。贴近领座时沿领围卷起。
          p.z -= (0.0158 * front ** 7 + 0.001 * tip) * (1 - t * t)
          p.z += 0.0048 * front ** 6 * bump(t - 0.68, 0.312)
          p.y -= 0.0014 * side * side * bump(t - 0.89, 0.23)
          p.x *= 1 - 0.068 * t * t
          // 把后领的硬边埋进后背，侧视时自然过渡到衣身。
          p.z += 0.0055 * Math.max(0, -z) ** 3 * (1 - t) ** 2
          p.y -= 0.0018 * Math.max(0, -z) * (1 - t)
          p.x += 0.0027 * x * bump(p.z + 0.022, 0.017) * bump(t - 0.36, 0.29)
          p.y += 0.0023 * front * (1 - t) - 0.0017 * (1 - front) * (1 - t)
          // 下缘内折并搭在衣身表面，侧看不会出现悬空的单层薄片。
          p.z -= 0.0052 * z * edge
          p.x *= 1 - 0.042 * edge
          p.y += 0.0007 * edge * edge
          p.shade = 0.922 + 0.04 * front - 0.16 * bump(t, 0.045) - 0.15 * bump(t - 1, 0.035)
          p.shade -= 0.13 * edge
          p.shade -= 0.065 * bump(t - 0.92, 0.067) + 0.08 * bump(t - 0.071, 0.03)
          p.shade += 0.05 * bump(t - 0.18, 0.08) - 0.04 * bump(Math.abs(x) - 0.234, 0.06)
          if (t > 0.88) {
            // 折领的上缘向内压出圆角，贴住领座。前端沿开襟分开，背面跟随颈根。
            const { radius, center, height } = neckAt(z, frame, true)
            const h = bound((t - 0.88) / 0.12, 0, 1)
            const wrap = h * h * (3 - 2 * h)
            const r = radius + 0.007 * (1 - h) + 0.002 * Math.sin(pi * h) - 0.001
            const opening = Math.sign(x) * Math.max(0, Math.abs(x) * r - 0.0022 * front ** 10)
            p.x = mix(p.x, opening, wrap)
            p.z = mix(p.z, center + r * z, wrap)
            p.y = mix(p.y, height + 0.0018 * Math.sin(pi * h) - 0.002 * h ** 3, wrap)
            p.shade *= 1 - 0.23 * h * h
          }
        },
        112,
        0.078,
        262,
      )
    }
    // 外套会盖住内搭的衣袖。隐藏这层几何体，避免泡泡袖或针织袖穿出外套。
    if (!skirt && !sleeveless && (coat || !underCoat)) {
      sleeveOffset = size()
      const cuff = block?.cuff ?? (short ? 0.682 : 0.478)
      const ext = coat ? 0.005 : 0
      // 沿真实手臂的同一条曲线追加半径。宽松外套和泡泡袖先消耗部分余量，腕骨处逐渐收拢。
      const volumeAt = armVolume(f)
      const room = (y: number) => {
        const radius = mix(0.021 + 0.002 * frame, 0.023 + 0.003 * frame, smooth(0.605, 0.684, y))
        const ease = coat ? 0.74 : gathered ? 1 - 0.38 * smooth(cuff, 0.742, y) : 1
        return radius * Math.max(0, volumeAt(y)) * ease * smooth(0.489, 0.532, y)
      }
      for (const sign of sides) {
        const match = stripes ? cut?.alignStripes(sign, hem, cuff) : undefined
        let sleeveRow = -1
        let band: ReturnType<typeof sleeveBand> | undefined
        const sleeve = (y: number, w: number, d: number, z = 0): Section => {
          // 同一身高下袖口更贴近腕骨，肱二头肌和弯肘处保留活动量。
          const wrist = top && !short ? bound((0.515 - y) / 0.018, 0, 1) : 0
          const scale = top
            ? 1 - (0.063 - 0.045 * frame) - (0.105 - 0.051 * frame) * bump(y - 0.718, 0.062)
            : 1
          const fit = block
            ? (0.776 + 0.091 * frame) * (1 - 0.089 * bump(y - 0.775, 0.029))
            : scale * (1 - wrist * (knit ? 0.071 : 0.158))
          const ridge = top ? bound((y - 0.753) / 0.054, 0, 1) : 0
          // 短袖的前后片原本留有较深的活动量，额外放量以横向为主，袖口随手臂向外移。
          const extra = room(y)
          const teeShift = tee
            ? (0.001 * smooth(0.764, 0.731, y) + extra * 0.19) * (1 - 0.7 * frame)
            : 0
          return [
            y,
            w * 0.936 * fit + ext + extra,
            d * 0.967 * fit + ext + extra * (tee ? 0.7 : 1),
            (arm(y) - 0.001 * (1 - frame) * wrist + teeShift) * sign,
            z - 0.005 * ridge - 0.0021 * (1 - frame) * wrist + teeShift,
          ]
        }
        const sleeveRows: Section[] = short
          ? [
              sleeve(cuff, tee ? 0.033 : 0.029, tee ? 0.037 : 0.033, -0.007),
              sleeve(cuff + 0.002, 0.036, 0.04, -0.007),
              sleeve(cuff + 0.009, 0.036, 0.04, -0.007),
              sleeve(0.734, dress ? 0.042 : 0.036, dress ? 0.047 : 0.042),
            ]
          : [
              sleeve(cuff, knit ? 0.0175 : 0.021, knit ? 0.021 : 0.024, 0.014),
              ...(oxford
                ? [
                    sleeve(0.481, 0.0213, 0.024, 0.0135),
                    sleeve(0.504, 0.022, 0.024, 0.009),
                    sleeve(0.506, 0.0227, 0.0245, 0.008),
                    sleeve(0.508, 0.022, 0.023, 0.008),
                  ]
                : [sleeve(0.501, knit ? 0.019 : 0.022, knit ? 0.021 : 0.024, 0.009)]),
              ...(knit
                ? [
                    sleeve(0.506, 0.022, 0.024, 0.008),
                    sleeve(0.512, 0.0245, 0.027, 0.007),
                    sleeve(0.529, 0.0305, 0.033, 0.005),
                    sleeve(0.562, 0.032, 0.036, -0.002),
                    sleeve(0.614, 0.034, 0.036, -0.008),
                    sleeve(0.655, 0.036, 0.038, -0.008),
                    sleeve(0.705, 0.039, 0.042, -0.004),
                  ]
                : [
                    sleeve(0.51, 0.025, 0.027, 0.007),
                    sleeve(0.535, 0.027, 0.03, 0.002),
                    sleeve(0.58, 0.029, 0.033, -0.005),
                    sleeve(0.626, 0.03, 0.033, -0.009),
                    sleeve(0.649, 0.031, 0.034, -0.009),
                    sleeve(0.705, 0.034, 0.039, -0.004),
                  ]),
            ]
        sleeveRows.push(
          sleeve(0.751, knit ? 0.038 : 0.036, 0.043),
          sleeve(0.778, knit ? 0.037 : 0.035, 0.042),
          sleeve(0.797, knit ? 0.033 : 0.029, 0.037),
          sleeve(0.811, 0.019, 0.026),
          sleeve(0.82, 0.003, 0.006),
        )
        loft(
          sleeveRows,
          color,
          (p, x, z, a, t, [, radiusZ]) => {
            p.region = 1
            fold(p, x, z, a, 0.00064)
            const drape =
              (short ? 0.0006 : shirt ? 0.00036 : 0.00085) *
              bump(p.y - 0.581, 0.067) *
              Math.sin(193 * p.y + Math.cos(3 * a) * 1.9 + Math.sin(6 * a))
            p.x += x * drape
            p.z += z * drape
            p.shade =
              (t < 0.074 ? 0.86 : 1) *
              (1 - 0.21 * Math.max(0, -sign * x) * bump(p.y - 0.658, 0.105))
            // 袖山向里倾斜，顶点埋入肩线，腋下到袖口保留顺畅的外轮廓。
            const cap = bump(p.y - 0.821, 0.031)
            const tuck = bound((p.y - (top ? 0.801 : 0.807)) / (top ? 0.019 : 0.013), 0, 1)
            if (top) {
              // 肩端向内收，袖山弧与前后片相切，接缝内侧压暗一线。
              const seam = Math.abs(p.x) - (sh - 0.012) + 0.094 * (p.y - 0.79)
              const stitch = bump(seam, 0.0041) * bump(p.y - 0.778, 0.049)
              p.shade *= 1 - (knit ? 0.072 : 0.061) * stitch
              p.z -= z * 0.00018 * stitch
              p.y -= cap * (0.0033 + 0.0011 * z * z)
              p.y -= (tee ? 0.25 : 1) * drop * bump(p.y - 0.772, 0.044) * (0.5 + 0.5 * x * sign)
              p.x +=
                sign * (tee ? 0.1 : 1) * drop * bump(p.y - 0.774, 0.044) * (0.5 + 0.5 * x * sign)
              p.x -= sign * 0.0019 * cap
            }
            if (tee) {
              p.y -= (0.0055 + 0.004 * bound((t - 0.82) / 0.14, 0, 1)) * cap
              const outside = 0.5 + 0.5 * x * sign
              p.x -= sign * outside * (0.002 + 0.0033 * bump(p.y - 0.75, 0.039))
              p.z -= z * 0.0018 * bump(p.y - 0.747, 0.025)
              // 肱三头肌在肩线后侧隆起，向内后方留出后袖的布量。
              const tricep = bump(p.y - 0.718, 0.024)
              p.z += (-0.0037 + 0.0019 * z) * tricep
              p.x -= sign * (0.0019 + 0.0016 * frame) * (1 - outside) * tricep
              p.x -= sign * 0.0025 * bump(p.y - 0.794, 0.018)
              // 袖山最高的收口环藏入肩缝，不把末行条纹卷回肩头。
              // 末环自身比收量还薄时，限制收量以免前后片翻面。
              p.z -= z * Math.min(0.006, radiusZ * 0.62) * smooth(0.71, 0.93, t)
              const tuckLine = p.y - 0.717 + 0.043 * x * sign
              const crease =
                (bump(tuckLine, 0.007) - 0.59 * bump(tuckLine + 0.009, 0.007)) *
                bump(x * sign + 0.22, 0.55)
              p.z += 0.0015 * z * crease
              p.shade *= 1 + 0.032 * crease
              // 肩峰承托布料，袖管前侧留出弯向腋下的压褶。
              const fold =
                creaseProfile(sign * x - 0.19 - 4.8 * (p.y - 0.73), 0.124) *
                bump(p.y - 0.733, 0.031)
              p.z += 0.0027 * z * fold
              p.y += 0.00096 * fold
              p.shade *= 1 + 0.061 * fold
            }
            p.x -= sign * (0.009 + 0.011 * tuck) * cap
            p.y -= (0.003 + 0.007 * tuck + 0.004 * z * z * (1 - tuck)) * cap
            p.y += 0.0082 * cap * bound((sh + 0.008 - Math.abs(p.x)) / 0.026, 0, 1)
            if (tee) {
              // 袖山内侧承托肩缝，外侧顺三角肌下落。按肩宽插值使两片轮廓的切线接近。
              const outside = smooth(0.72, 0.95, Math.abs(p.x) / sh)
              p.y += (0.0032 - 0.008 * outside) * smooth(0.74, 0.794, p.y)
              // 让袖山前侧与锁骨下方的衣片相切，侧后方留出肩胛的厚度。
              const deltoid = bump(p.y - 0.787, 0.026)
              p.z -= deltoid * (0.0018 + 0.0025 * z)
              p.x += sign * outside * 0.0016 * deltoid
              const close = smooth(0.78, 0.99, t)
              p.x -= sign * 0.0032 * close * (1 - outside * 0.78)
              p.z -= 0.0023 * close
              p.y += 0.0028 * deltoid * outside - 0.0026 * close * (1 - outside * 0.85)
            }
            if (knit || shirt) {
              // 肩峰在袖山外端，越过肩峰后的布面顺重力垂下，袖山后侧向肩胛收拢。
              const outer = 0.5 + 0.5 * x * sign
              const crown = bump(p.y - 0.781, 0.048)
              const elbow = bump(p.y - 0.632, 0.072)
              const joint = bound((t - 0.93) / 0.07, 0, 1)
              p.x +=
                sign *
                ((knit ? 0.011 : 0.0055) * crown * outer -
                  (knit ? 0.004 : 0.0013) * elbow -
                  0.006 * joint * joint)
              p.y += (knit ? 0.0094 : 0.0073) * cap * (0.52 + 0.48 * outer) * (1 - joint * joint)
              p.z -= 0.0036 * crown * (1 - outer)
              if (shirt) {
                // 衬衫袖窿上端顺着肩线斜落。把多余布量从上臂外侧送回肩点，弱化球形轮廓。
                const shoulderEnd = crown * outer * (0.7 + 0.3 * frame)
                p.x -= sign * shoulderEnd * 0.0053
                p.y += cap * (0.0035 - 0.0046 * outer) * (1 - joint)
                p.z -= 0.0024 * crown * z
                // 袖山受肩峰承托，余量从后肩斜向前臂落下，前袖窿的褶量更浅。
                const ridge = p.y - 0.741 + 0.026 * x * sign + 0.015 * z
                const tension =
                  (bump(ridge, 0.019) - 0.65 * bump(ridge + 0.021, 0.018)) *
                  bump(x * sign - 0.18, 0.67)
                const ridgeLift = 0.00195 * tension * (1 - 0.31 * z)
                p.x += x * ridgeLift
                p.z += z * (ridgeLift - 0.0021 * crown * (1 - outer))
                p.y -= cap * (0.0012 + 0.0035 * z)
                p.shade *= 1 + 0.035 * tension
              }
            }
            if (top) shapeShoulder(p, sh, f.male, tee, knit, true)
            printAt(
              p,
              c,
              x,
              z,
              (1 - t) *
                (short ? (dress ? 0.14 : 0.305) : coat ? (hem < 0.4 ? 0.516 : 0.89) : 0.923) +
                0.032,
              0.141,
              sign > 0 ? 0.879 : 0.121,
            )
            if (cut) {
              // 袖山压低后，横纹按实际高度推进，避免将末段图案挤在几毫米内。
              // 袖山沿肩峰向外侧斜落，内侧顺着腋下的自然张力略微收紧。
              const slope = smooth(0.692, 0.785, p.y)
              const tilt = 0.0033 * sign * x * slope * (1 - 0.8 * smooth(0.764, 0.8, p.y))
              const height = match
                ? match(p.y + tilt)
                : stripes
                  ? bound(
                      (p.y - cuff + tilt + 0.073 * (p.y - 0.74) * slope) / (0.824 - cuff),
                      0,
                      0.965,
                    )
                  : t
              // 条纹到达袖山时沿中线收窄取样，避免把最后一行像素拉成竖线。
              const across = match ? x * (1 - 0.85 * smooth(0.9, 0.99, height)) : x
              Object.assign(p, cut.sleeve(across, z, sign, height))
              p.paint = stripes ? 1 : edge(z)
              const seam = bump(p.y - cuff - 0.008, 0.0014)
              p.shade *= 1 - 0.088 * seam
              p.y += 0.0037 * x * sign * bump(p.y - cuff, 0.043)
            } else if (c && !c.striped) {
              if (p.v !== sleeveRow) {
                sleeveRow = p.v
                band = sleeveBand(c, p.v, sign)
              }
              if (band?.valid) p.u = band.center + band.radius * x
              else p.paint = 0
              p.paint *= 1 - bound((p.y - 0.746) / 0.057, 0, 1)
              if (oxford) p.paint *= 0.62
              if (cardigan) p.paint *= 1 - 0.37 * bump(p.y - 0.556, 0.046)
            }
            if (stripes && !cut) stripeUV(p)
            if (!short) {
              // 袖口收束时的纵向堆积和弯肘处的横向拉力采用不同褶向。
              const h = p.y - cuff
              const cuffEase = bound((h - 0.026) / 0.013, 0, 1)
              const pile = bump(h - 0.061 + 0.009 * x * sign, 0.038)
              const elbow = bump(h - 0.145 - 0.015 * z, 0.044)
              const drift = Math.sin(192 * h + 2.1 * x * sign + 1.2 * Math.cos(a * 3))
              const under = Math.sin(221 * h - 1.9 * z + Math.sin(a * 4 + sign))
              // 左手更靠前，肘窝的压褶更集中，袖口的余量沿斜纹向后消失。
              const elbowLine = h - 0.146 + 0.017 * x * sign - 0.013 * z + 0.007 * sign
              const pull =
                (0.72 + 0.28 * z) *
                (sign < 0 ? 1 : 0.69) *
                (bump(elbowLine, 0.013) -
                  0.71 * bump(elbowLine + 0.018, 0.011) +
                  0.61 * bump(elbowLine + 0.036 - 0.016 * x, 0.012))
              const seam = h - 0.059 - 0.018 * x * sign + 0.015 * z
              const breakLine =
                bump(seam, 0.013) -
                0.77 * bump(seam + 0.012, 0.008) +
                0.46 * bump(seam - 0.016 - 0.015 * x, 0.01)
              const pressure = shirt
                ? pull + breakLine + 0.16 * under * elbow
                : 0.72 * drift * pile +
                  0.69 * under * elbow * (0.8 + 0.2 * z) +
                  0.44 * pull +
                  0.41 * breakLine
              const slack = knit ? 0.0013 * pile - 0.0003 : shirt ? 0.0004 + 0.0012 * pile : 0.0008
              const bulge =
                cuffEase *
                (slack + (shirt ? 0.0027 : knit ? 0.00155 : 0.00142) * pressure) *
                (1 - cap)
              if (oxford)
                p.shade *= 1 - 0.194 * bump(h - 0.029, 0.0019) - 0.098 * bump(h - 0.003, 0.0019)
              p.x += x * bulge
              p.z += z * bulge
              p.y += 0.0017 * Math.sin(5 * a + 2.5 * t + sign) * pile * cuffEase
              p.shade *= 1 + 0.044 * pressure * cuffEase
              // 胸围余量只微调肘褶，避免胸围增大时把整条袖管反向收窄。
              const sleeveEase =
                (0.0007 + 0.00045 * pressure) * excess * cuffEase * bump(h - 0.15, 0.114)
              p.x += x * sleeveEase
              p.z += z * sleeveEase
              const wristShift = bound((f.height - (f.male ? 178 : 168)) * 0.0011, -0.009, 0.013)
              p.y += wristShift * bump(h, 0.115)
              if (knit) {
                const sag =
                  h - 0.059 + 0.008 * x * sign - 0.013 * z + 0.005 * Math.sin(4 * a + sign)
                const pleat = bump(sag, 0.019) - 0.55 * bump(sag - 0.021, 0.014)
                const roll =
                  Math.cos(8 * a - 0.9 * Math.sin(h * 27 + 3 * a) + sign) * bump(h - 0.063, 0.058)
                const hang =
                  (Math.sin(a * 5 + 1.1 * Math.sin(14 * h + sign)) +
                    0.4 * Math.cos(9 * a - 7 * h)) *
                  bump(h - 0.186, 0.105)
                const lift = (0.0028 * pleat + 0.0018 * roll + 0.0017 * hang) * cuffEase
                p.x += x * lift
                p.z += z * lift
                p.y -= (0.0028 * pleat + 0.0017 * roll) * cuffEase
                p.shade *= 1 + 0.068 * pleat + 0.053 * roll + 0.049 * hang
              }
              if (knit && h < 0.028) {
                p.region = 2
                // 罗纹袖口靠腕骨内折，上缘缝口略收，受力后保留细微起伏。
                const welt = bump(h - 0.0035, 0.0027)
                const seam = bump(h - 0.025, 0.0026)
                const edge = 0.00095 * welt - 0.00055 * seam - 0.00065 * bump(h, 0.0018)
                p.x += x * edge
                p.z += z * edge
                p.y += 0.0009 * Math.sin(3 * a + sign) * bump(h - 0.014, 0.008)
                p.shade *= 1 - 0.15 * seam + 0.041 * welt - 0.14 * bump(h, 0.0019)
              }
            }
          },
          gathered ? 72 : knit || tee ? 64 : 44,
          0,
          gathered ? 285 : knit || tee ? 266 : oxford ? 210 : 173,
        )
      }
    }
  }
  if (g.slot === '下装' && !skirt) {
    const tailored = pattern === '长裤' && /直筒|西裤/.test(g.name)
    const width = tailored
      ? bound(0.046 + 0.11 * (hip - 0.1), 0.043, 0.05)
      : pattern === '阔腿裤'
      ? 0.052
      : pattern === '短裤'
      ? 0.05
      : bound(0.033 + (shape - 1) * 0.014, 0.031, 0.043)
    const cuff =
      (pattern === '短裤' ? 0.31 : tailored ? 0.034 : pattern === '阔腿裤' ? 0.039 : 0.047) +
      bound((-gap.inseam / f.height) * 0.62, -0.011, 0.023)

    // 裤管从裆点开始逐渐变为半个腰部截面，两条裤腿沿前后中缝闭合。
    for (const sign of sides) {
      const rows: Section[] = [
        [cuff, width, width + 0.006],
        ...(tailored && !g.photo
          ? ([
              [cuff + 0.002, width + 0.0008, width + 0.0067],
              [cuff + 0.007, width + 0.0005, width + 0.0064],
              [cuff + 0.008, width + 0.0002, width + 0.006],
            ] as Section[])
          : []),
        [cuff + 0.01, width + 0.0005, width + 0.006],
      ]
      if (tailored)
        rows.push(
          [0.072, width + 0.0008, width + 0.008],
          [0.194, width + 0.0005, width + 0.007],
          [0.276, width + 0.0002, width + 0.008],
          [0.326, width + 0.0015, width + 0.01],
        )
      else if (cuff < 0.3)
        rows.push(
          [0.13, width + 0.001, width + 0.006],
          [0.207, width + 0.004, width + 0.01],
          [0.264, width + 0.002, width + 0.009],
          [0.292, width + 0.003, width + 0.01],
        )
      const fork = crotch - 0.026
      const upper = hip + (tailored ? 0.006 : 0.004) + 0.008 * Math.max(0, seatSlack)
      // 臀峰前后保留完整的插值区间。腿长变化时只移动峰值，不让相邻控制环挤在同一高度。
      const peak = 0.488 + 0.24 * (crotch - 0.46)
      rows.push(
        [
          0.364,
          tailored ? width + 0.003 : Math.max(width, 0.044),
          tailored ? width + 0.014 : 0.057,
        ],
        [fork, upper / 2, hd * (tailored ? 0.97 : 0.92)],
        [peak, upper / 2, hd + 0.004],
        [0.533, Math.max(hip - 0.004, wa * 0.93) / 2, Math.max(hd - 0.005, wd * 0.93)],
        [0.563, (wa + 0.013) / 2, wd + 0.009],
        [0.574, (wa + 0.009) / 2, wd + 0.007],
        [0.582, (wa + 0.009) / 2, wd + 0.009],
      )
      loft(
        rows,
        color,
        (p, dx, dz, a, t, radiusAt) => {
          const y = p.y,
            radius = radiusAt[0]
          // 大腿上段把两个圆形截面渐变为一条腰线。裆弧只在内缝附近向下收拢，
          // 避免把整条裤管的前面拉向裆点。前后中线共享同一组接缝坐标。
          const alpha = bound((y - fork) / 0.054, 0, 1)
          const blend = alpha * alpha * (3 - 2 * alpha)
          const hipStart = bound((y - fork + 0.098) / 0.098, 0, 1)
          const seat = hipStart * hipStart * (3 - 2 * hipStart)
          const center = mix(Math.max(leg(y), radius), radius, seat)
          const half = a / 2
          const w = Math.sin(half) < 0.00001 ? 0 : Math.sin(half)
          const fraction = mix(w * w, w, blend)
          const outer = Math.sqrt(Math.max(0, 1 - fraction * fraction))
          const saddle = 1 - (1 - alpha) ** 3 * Math.exp(-11 * w)
          const zProfile = mix(dx, Math.sign(Math.cos(half)) * outer * saddle, seat)
          p.x = sign * (center - radius + 2 * radius * fraction)
          p.z = radiusAt[1] * zProfile - 0.004 * bump(y - 0.514, 0.051)
          let seamShade = 1
          if (tailored && !g.photo) {
            // 裤线由前后片真实隆起形成。上段跟随髋位，下段在脚背处被堆褶打断。
            const outside = bound(Math.abs(p.x) * 130, 0, 1)
            const kneeLine = 0.265 + sign * 0.011 + 0.12 * (crotch - 0.46)
            const knee = bump(y - kneeLine, 0.037)
            const slack = bound(1 + gap.inseam * 0.05, 0.54, 1.52)
            const ankle = bump(y - cuff - 0.029, 0.027)
            const ridge = Math.abs(p.x) - center + 0.0026 * knee * sign + 0.006 * ankle * sign
            const fold = (1 - 0.61 * knee - 0.85 * ankle) * bound((0.555 - y) / 0.095, 0, 1)
            const ridgeShape =
              0.0031 * bump(ridge, 0.0054) - 0.0012 * bump(Math.abs(ridge) - 0.012, 0.0078)
            // 承重腿前膝拉平，弯曲腿的褶从膝窝向外缝散开，避免整圈等深。
            const pull = (sign < 0 ? 0.51 : 1) * (0.6 - 0.36 * dx + 0.14 * dz)
            const pressure =
              slack *
              (0.00198 * pull * knee * Math.sin((y - kneeLine) * 166 + 2.78 * dz + 0.77 * dx) +
                0.0029 *
                  ankle *
                  (0.74 + 0.24 * dx) *
                  Math.sin(178 * (y - cuff) - 2.5 * dz + 1.2 * sign))
            const sideSeam = bump(dx, 0.088) * bound(-dz * 5, 0, 1)
            const hem = bump(y - cuff - 0.008, 0.0019)
            const pinch =
              bump(Math.abs(p.x) - 0.051 - 0.154 * (y - 0.47), 0.006) *
              bump(y - 0.506, 0.051) *
              Math.max(zProfile, 0)
            const offset = pressure - 0.0011 * sideSeam - 0.00086 * hem
            p.z += outside * (offset * zProfile + fold * ridgeShape * zProfile ** 3 - 0.002 * pinch)
            p.x -= outside * sign * offset * dz
            seamShade = 1 - 0.11 * sideSeam - 0.08 * hem - 0.068 * pinch
          } else if (!tailored) {
            const creases =
              (0.00078 * Math.sin(7 * a + 4 * y) + 0.00049 * Math.sin(12 * a + 3 * y)) * (1 - seat)
            const knee =
              0.00125 *
                bump(y - 0.276 - sign * 0.006, 0.036) *
                Math.sin(y * 150 + 2.3 * dx + 1.3 * dz * sign) +
              0.00185 *
                bump(y - cuff - 0.035, 0.027) *
                Math.sin(y * 197 + 2.5 * dx + 1.4 * dz * sign)
            const press = bump(dz - 0.045 * Math.sin(y * 29), 0.154)
            p.x -= sign * (creases + knee) * dz * Math.min(1, Math.abs(p.x) * 160)
            p.z += (creases + knee) * dx + 0.0018 * press * dx * (1 - seat)
          }
          p.arc = sign * (a - pi / 2) * (width + 0.006)
          p.y +=
            ((tailored ? 0.011 : 0.007) * Math.max(0, dx) ** 2 + 0.002 * dz) * bump(y - cuff, 0.022)
          const v = (0.582 - y) / (0.582 - cuff)
          const flatX = mix(sign * (0.535 - 0.347 * dz), sign * w, blend)
          printAt(p, c, flatX, mix(dx, Math.cos(half), blend), v)
          if (c && y < fork) p.u = bound(p.u, sign < 0 ? 0.043 : 0.58, sign < 0 ? 0.42 : 0.957)
          p.shade =
            seamShade *
            (y > 0.572 ? 0.9 : 1) *
            (t < 0.018 ? 0.86 : 1) *
            (1 - 0.13 * bump(y - 0.53, 0.022)) *
            (1 - 0.07 * bump(p.x, 0.004) * bump(y - fork, 0.042))
        },
        52,
        0.00001,
        153,
        false, // 裤管从内侧缝展开，左右半腰在前后中心合拢。
      )
    }
  }
  if (g.slot === '鞋履') {
    const sneaker = pattern === '运动鞋',
      boot = pattern === '短靴'
    const moccasin = !g.photo && g.asset === 8 && !sneaker && !boot
    const runner = !g.photo && g.asset === 9 && sneaker
    const sampled = g.photo && c ? shoeColors(c.raw, sneaker) : undefined
    const laces = runner ? [248, 246, 241] : sampled?.laces
    for (const sign of sides) {
      const x = 0.065 * sign
      const sole = sampled?.midsole ?? (sneaker ? [225, 225, 217] : [44, 43, 39])
      loft(
        [
          [0, 0.03, 0.078, x, 0.031],
          ...(runner || sampled?.outsole
            ? ([
                [0.0041, 0.032, 0.08, x, 0.031],
                [0.0044, 0.0318, 0.0797, x, 0.031],
                [0.0049, 0.0322, 0.0802, x, 0.031],
              ] as Section[])
            : []),
          [0.006, 0.033, 0.08, x, 0.031],
          ...(moccasin
            ? ([
                [0.009, 0.0328, 0.0798, x, 0.031],
                [0.0105, 0.032, 0.079, x, 0.031],
                [0.0115, 0.0333, 0.0804, x, 0.031],
              ] as Section[])
            : []),
          [0.013, 0.033, 0.08, x, 0.031],
          [0.015, 0.031, 0.078, x, 0.031],
        ],
        sole,
        (p, x, z, a, t) => {
          // 鞋跟和前掌着地，足弓处向内收。
          p.y += 0.003 * bump(z + 0.23, 0.34) * (1 - t) + 0.0018 * bump(z - 1, 0.2)
          p.x -= x * 0.004 * bump(z + 0.28, 0.35)
          p.shade = 0.77 + 0.19 * t
          if (sampled?.outsole && t < 0.3) p.dye = sampled.outsole
          if (runner) {
            // 抬起橡胶前端包裹鞋头，浅色中底和深色抓地层各有一道独立的边沿。
            const guard = bump(1 - z, 0.096)
            const tread = Math.max(0, Math.cos(42 * z))
            p.y += 0.0009 * tread * (1 - t) ** 4 + 0.0034 * guard * t
            const rubber = smooth(0.335, 0.28, t - 0.022 * guard)
            p.dye = [mix(242, 61, rubber), mix(240, 57, rubber), mix(232, 54, rubber)]
            p.shade = 0.94 - 0.15 * bump(t - 0.3, 0.038) - 0.14 * tread * (1 - t)
          }
          if (moccasin) p.shade *= 1 - 0.26 * bump(t - 0.7, 0.06) + 0.18 * bump(t - 0.79, 0.053)
        },
        runner ? 128 : 48,
      )
      const shoe: Section[] = [
        [0.013, 0.032, 0.079, x, 0.031],
        [0.025, 0.032, 0.078, x, 0.031],
        ...(moccasin
          ? ([
              [0.028, 0.0318, 0.075, x, 0.029],
              [0.0295, 0.0317, 0.074, x, 0.028],
              [0.031, 0.0316, 0.072, x, 0.027],
              [0.032, 0.0314, 0.07, x, 0.026],
            ] as Section[])
          : []),
        [0.034, 0.031, 0.066, x, 0.024],
        [0.048, 0.028, 0.047, x, 0.008],
        [0.057, 0.024, 0.035, x, -0.002],
        [0.065, 0.023, 0.031, x, -0.005],
      ]
      if (boot) shoe.push([0.095, 0.024, 0.03, x, -0.006], [0.14, 0.03, 0.036, x, -0.009])
      const sections: [number, number, number, number, number][] = []
      const toeDrop = (z: number, t: number) => 0.009 * Math.max(z, 0) ** 2 * bump(t - 0.45, 0.37)
      const upper: Surface = (p, x, z, a, t, [rx, rz]) => {
        const h = p.y
        if (a === 0) sections.push([h, rx, rz, p.z - rz, t])
        printAt(p, c, z, Math.abs(x), 0.8 - 0.29 * t, 0.66)
        p.paint *= sampled ? 0.72 : 0.49 * Math.abs(x)
        if (sampled) p.dye = sampled.upper
        p.y -= toeDrop(z, t)
        p.shade = 0.84 + 0.16 * t + 0.073 * bump(t - 0.24, 0.036) - 0.16 * bump(t - 0.21, 0.025)
        p.x -= x * 0.003 * bump(z + 0.22, 0.37)
        if (runner) {
          // 单品原图右脚分别取样网眼、浅灰绒面和后跟，避开另一只鞋和鞋底。
          const cap = p.z - 0.095 + 0.039 * x * x
          const heel = -p.z - 0.015 - 0.27 * (h - 0.03)
          const panel = Math.max(cap, heel)
          const suede = panel > 0
          p.u = suede ? (cap > heel ? 0.45 + 0.12 * x : 0.923 + 0.018 * x) : 0.76 - 0.055 * z
          p.v = suede ? (cap > heel ? 0.79 - 0.025 * z : 0.5 - 0.093 * t) : 0.56 - 0.11 * t
          p.dye = suede ? [193, 187, 178] : [240, 239, 236]
          p.paint = 0.54
          const edge = bump(panel, 0.0023)
          p.x += 0.0009 * x * edge
          p.y += 0.0008 * edge * t
          p.shade = 0.99 - 0.14 * edge - 0.08 * bump(h - 0.016, 0.0017)
        }
        if (moccasin && z > 0.03) {
          // 鞋头围缝随鞋楦包覆，皮面在车线两边隆起。前掌弯折留下两条浅褶。
          const toe = bound((z - 0.03) / 0.26, 0, 1)
          const piping = bump(h - 0.0295, 0.00145) * toe
          const stitch = bump(h - 0.032, 0.0012) * toe
          const flex =
            bump(p.z - 0.064 - sign * 0.005 * x, 0.005) - 0.65 * bump(p.z - 0.072, 0.0038)
          p.y += 0.0012 * piping - 0.0004 * stitch + 0.001 * flex * bump(h - 0.041, 0.009)
          p.x += 0.0013 * x * piping - 0.001 * sign * toe * z * z
          p.z += 0.0018 * z * piping
          p.shade *= 1 + 0.21 * piping - 0.24 * stitch + 0.046 * flex
        }
      }
      loft(shoe, color, upper, runner ? 80 : 48, 0, runner ? 435 : 139)
      if (!laces && !moccasin) continue

      // 从构建鞋面的同一组截面反解脚背高度，鞋带和横带沿脚背弯曲，避免落入鞋楦内部。
      const instep = (offset: number, z: number) => {
        let lastZ = Infinity,
          lastY = 0
        for (const [h, rx, rz, center, t] of sections) {
          const depth = Math.sqrt(Math.max(0, 1 - (offset / rx) ** 2))
          const here = center + rz * depth
          const height = h - toeDrop(depth, t)
          if (z >= here && lastZ > here && lastY > 0)
            return mix(height, lastY, bound((z - here) / (lastZ - here), 0, 1))
          lastZ = here
          lastY = height
        }
        return lastY
      }
      if (laces) {
        // 鞋舌两侧的系带片压住鞋面，鞋带从孔位穿出，交叉处交替叠放。
        const eyelet = (i: number) => 0.012 + 0.00075 * i
        const laceZ = (i: number) => 0.076 - 0.0074 * i
        for (const side of sides) {
          const panel = Array.from({ length: 7 }, (_, j) => {
            const u = (j - 3) / 3
            return Array.from({ length: 39 }, (_, k) => {
              const row = 5.5 - k * (6 / 38)
              const dx = side * eyelet(row) + 0.0042 * u
              const z = laceZ(row)
              const hole = bump(row - Math.round(row), 0.18) * bump(u, 0.32)
              return {
                x: x + dx,
                y: instep(dx, z) + 0.0011 - 0.0014 * u ** 6 - 0.0004 * hole,
                z,
                u: 0,
                v: 0,
                paint: 0,
                shade: 0.93 - 0.48 * hole - 0.09 * u ** 6,
              }
            })
          })
          builder.ribbon(panel, sampled?.upper ?? [235, 233, 228])
        }
        for (let row = 0; row < 5; row++)
          for (const side of sides) {
            const lace = Array.from({ length: 19 }, (_, j) => {
              const u = j / 9 - 1
              const index = row + (1 + side * u) * 0.5
              const dx = u * eyelet(index)
              const over = (row % 2 ? side : -side) > 0
              return [-1, -0.73, 0, 0.73, 1].map((v) => {
                const z = laceZ(index) + 0.00148 * v
                const rise = 0.0019 + (over ? 0.0011 * bump(u, 0.39) : 0)
                return {
                  x: x + dx,
                  y: instep(dx, z) + rise * (1 - u ** 8) - 0.00065 * v ** 4,
                  z,
                  u: 0,
                  v: 0,
                  paint: 0,
                  shade: 0.995 - 0.24 * v ** 4 - 0.18 * u ** 8,
                }
              })
            })
            builder.ribbon(lace, laces)
          }
      } else {
        // 便士乐福鞋用同色皮横带，横带中央的狭缝沿脚背向内凹陷。
        const saddle = Array.from({ length: 37 }, (_, i) => {
          const u = i / 18 - 1
          const dx = 0.026 * u
          return [-1, -0.9, -0.78, -0.4, -0.22, -0.13, 0, 0.13, 0.22, 0.4, 0.78, 0.9, 1].map((t) => {
            const z = 0.054 + 0.009 * t - 0.004 * u * u
            const slit = smooth(0.45, 0.31, Math.abs(u)) * smooth(0.22, 0.1, Math.abs(t))
            return {
              x: x + dx,
              y: instep(dx, z) + 0.0024 - 0.003 * u ** 6 - 0.0023 * t ** 8 - 0.0018 * slit,
              z,
              u: 0,
              v: 0,
              paint: 0,
              shade: 1.1 - 0.22 * bump(Math.abs(t) - 0.78, 0.08) - 0.87 * slit,
            }
          })
        })
        builder.ribbon(saddle, color)
      }
    }
  }
  if (g.slot === '包袋') makeBag(builder, f, g, c)
  const mesh = finish()
  mesh.garment = g
  mesh.sleeveOffset = sleeveOffset
  mesh.skirt = skirt || dress || coat
  mesh.material =
    g.slot === '鞋履' || g.slot === '包袋'
      ? 'leather'
      : /毛|针织/.test(g.fabric + g.name)
        ? 'wool'
        : 'cloth'
  const finished = finishGarment(mesh, vertexFloats)
  joinBackSeams(finished.vertices, finished.backSeams)
  return finished
}

// 褶皱沿展开弧长起伏，后缝两侧的弧长符号相反。共用位置、法线和阴影，保留两侧的纹理坐标。
// 只处理放样时标记的同一条缝，敞开的前襟、翻领和口袋各自独立。
export function joinBackSeams(v: Float32Array, seams?: Uint16Array) {
  if (!seams) return
  for (const id of seams) {
    const b = id * vertexFloats,
      a = b - vertexFloats
    const x = v[a + 3] + v[b + 3],
      y = v[a + 4] + v[b + 4],
      z = v[a + 5] + v[b + 5]
    const length = Math.hypot(x, y, z)
    for (let k = 0; k < 3; k++) {
      v[a + k] = v[b + k] = 0.5 * (v[a + k] + v[b + k])
      if (length > 1e-8) v[a + 3 + k] = v[b + 3 + k] = (v[a + 3 + k] + v[b + 3 + k]) / length
    }
    v[a + 12] = v[b + 12] = 0.5 * (v[a + 12] + v[b + 12])
  }
}

export function calculateNormals(verts: number[] | Float32Array, indices: number[] | Uint16Array) {
  const stride = vertexFloats
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * stride,
      b = indices[i + 1] * stride,
      c = indices[i + 2] * stride
    const x = verts[b] - verts[a],
      y = verts[b + 1] - verts[a + 1],
      z = verts[b + 2] - verts[a + 2]
    const u = verts[c] - verts[a],
      v = verts[c + 1] - verts[a + 1],
      w = verts[c + 2] - verts[a + 2]
    for (const q of [a, b, c]) {
      verts[q + 3] += y * w - z * v
      verts[q + 4] += z * u - x * w
      verts[q + 5] += x * v - y * u
    }
  }
  for (let j = 0; j < verts.length; j += stride) {
    const d = Math.hypot(verts[j + 3], verts[j + 4], verts[j + 5]) || 1
    for (let k = 3; k < 6; k++) verts[j + k] /= d
  }
}
