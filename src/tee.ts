import { segment } from './vision.ts'
import { bound, type Cloth } from './fitting.ts'

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const median = (values: number[], fallback: number) =>
  values.length ? values.sort((a, b) => a - b)[values.length >> 1] : fallback

// 内置白底原图使用 RGB 编码，透明单品图和自选照片直接沿用各自的掩码。
export function whiteBackgroundTee(source: {
  width: number
  height: number
  channels: number
  data: ArrayLike<number>
}) {
  const { width, height, channels, data } = source
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) rgba[4 * i + c] = data[i * channels + c]
    rgba[4 * i + 3] = 255
  }
  // 原图有接近白底的浅色条纹。只移除和边界连通的近白背景，避免吃掉右袖浅色区域。
  return segment({ width, height, data: rgba }, 9).img
}

// 只跟随当前单衣的生命周期。改体型时复用裁片测量，衣柜换照片后不复用旧纹理。
const cuts = new WeakMap<Cloth, ReturnType<typeof measureTee>>()
export function createTee(c: Cloth) {
  const found = cuts.get(c)
  if (found) return found
  const cut = measureTee(c)
  cuts.set(c, cut)
  return cut
}

// 量体只使用净衣身，袖口的方向和颜色均从各自一侧读取。
function measureTee(c: Cloth) {
  const { width: w, height: h, data } = c.raw
  const pixel = (x: number, y: number) =>
    4 * (bound(Math.floor(y), 0, h - 1) * w + bound(Math.floor(x), 0, w - 1))
  const solid = (x: number, y: number) =>
    x >= 0 && x < w && y >= 0 && y < h && data[pixel(x, y) + 3] > 150
  const edge = (sign: number, y: number) => {
    const row = c.at(y / h)
    return sign < 0 ? row.left * w : (1 - row.right) * w
  }
  const over = (a: number, b: number, fn: (x: number) => number) => {
    const values = []
    for (let x = Math.ceil(a); x < b; x++) values.push(fn(x))
    return values
  }
  const width = (y: number) => w - edge(-1, y) - edge(1, y)
  const waist = median(over(0.52 * h, 0.63 * h, width), w * 0.6)
  const hem = median(over(0.91 * h, 0.968 * h, width), waist)
  const side = (sign: number) => {
    // 从腰线向上找袖口向两侧伸出的转折，向下取中位数避开腋下的锯齿。
    const baseline = median(
      over(0.49 * h, 0.57 * h, (y) => edge(sign, y)),
      w * 0.2,
    )
    let end = Math.floor(0.54 * h)
    while (end > 0.19 * h && edge(sign, end) >= baseline - 0.04 * w) end--
    const pit = median(
      over(end + 1, end + 0.05 * h, (y) => edge(sign, y)),
      baseline,
    )
    const outer = Math.min(pit, ...over(0.095 * h, end, (y) => edge(sign, y)))
    const span = Math.max(0.06 * w, pit - outer)
    const at = (q: number) => outer + q * span
    const world = (x: number) => (sign < 0 ? x : w - x)
    const border = (q: number, top = false) => {
      const x = world(at(q))
      for (let y = top ? 0 : end; y >= 0 && y < h; y += top ? 1 : -1)
        if (solid(x, y)) return y + 0.5
      return top ? 0.1 * h : end
    }
    // 取内外两段下缘拟合袖口斜率，横条和袖口沿同一切线分布。
    const lower = (q: number) =>
      median(
        over(-2, 3, (i) => border(q + i * 0.03)),
        end,
      )
    const slope = bound((lower(0.73) - lower(0.2)) / (0.53 * span), -0.65, 0.85)
    const bottom = lower(0.47) - slope * 0.035 * span
    const apex = bound(0.59 + slope * 0.41, 0.45, 0.82)
    const top = Math.min(bottom - 1, border(apex, true) + 0.05 * h)
    const cuff = Math.hypot(bottom - top, span * (apex - 0.5)) / h
    return { pit, outer, span, world, slope, bottom, apex, top, cuff }
  }
  const left = side(-1),
    right = side(1)
  const chest = Math.max(1, w - left.pit - right.pit)
  const middle = left.pit + chest / 2
  // 领边使用靠近中线的实际布色。高反差横条取深色簇，纯色及印花保留领边中值。
  const neck: number[] = []
  for (let y = 0; y < 0.13 * h; y++)
    for (let x = middle - 0.19 * chest; x < middle + 0.19 * chest; x++)
      if (solid(x, y)) neck.push(pixel(x, y))
  neck.sort((i, j) => data[i + 1] - data[j + 1])
  const start = Math.floor(neck.length * (c.striped ? 0.08 : 0.35))
  const patch = neck.slice(start, start + Math.ceil(0.22 * neck.length))
  const collar = c.tone.map((fallback, k) =>
    median(
      patch.map((i) => data[i + k]),
      fallback,
    ),
  )

  // 只在碰到透明缝时沿原图纹向寻找实色像素，保留两只袖子的独立印花。
  function sample(x: number, y: number, slope: number, anchor: number) {
    x = bound(x, 0.5, w - 0.5)
    y = bound(y, 0.5, h - 0.5)
    if (!solid(x, y)) {
      const dir = x < anchor ? 1 : -1
      for (let i = 1; i <= w; i++) {
        const dx = dir * i
        if (solid(x + dx, y + dx * slope)) {
          x += dx
          y += dx * slope
          break
        }
        if (solid(x - dx, y - dx * slope)) {
          x -= dx
          y -= dx * slope
          break
        }
      }
    }
    return { u: bound(x / w, 0.5 / w, 1 - 0.5 / w), v: bound(y / h, 0.5 / h, 1 - 0.5 / h) }
  }
  function body(x: number, z: number, level: number) {
    const y = mix(0.145, 0.988, bound(level, -0.085, 1)) * h
    const a = Math.max(edge(-1, y), level < 0.4 ? left.pit : 0)
    const b = w - Math.max(edge(1, y), level < 0.4 ? right.pit : 0)
    const u = mix(middle, mix(a, b, 0.5 + 0.44 * x), z < 0 && !c.striped ? 0.09 : 1)
    return sample(u, y, 0, middle)
  }
  function sleeve(x: number, z: number, sign: number, t: number) {
    const { outer, span, world, slope, bottom, apex, top } = sign < 0 ? left : right
    const along = bound(t, 0, 1)
    const center = outer + span * mix(0.5, apex, along)
    // 横纹的袖窿是斜裁的，靠近肩点时沿袖中线取较窄的一束，避开相邻前片。
    const ramp = bound((along - 0.12) / 0.58, 0, 1)
    const cap = c.striped ? ramp * ramp * (3 - 2 * ramp) : 0
    const axis = c.striped ? outer + span * (0.5 + 0.12 * along) : center
    const radius = span * (c.striped ? 0.325 - 0.275 * cap : mix(0.325, 0.115, along * along))
    const offset = -sign * x * radius
    const tilt = slope + 0.08 * cap
    const y = mix(bottom - 1.5, top, along) + (axis - center) * slope + offset * tilt
    return sample(world(axis + offset), y, -sign * tilt, world(axis))
  }
  // 分别比对两袖与净前片的明暗变化。只校正取样的高度和间距，颜色仍取自本侧袖片。
  function alignStripes(sign: number, hem: number, cuff: number) {
    const luminance = ({ u, v }: { u: number; v: number }) => {
      const i = pixel(u * w, v * h)
      return (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255
    }
    const signal = Array.from({ length: 257 }, (_, i) => luminance(sleeve(0, 1, sign, i / 256)))
    const chest = Array.from({ length: 51 }, (_, i) =>
      luminance(body(sign * 0.75, 0.66, (0.807 - (0.758 + i * 0.001)) / (0.807 - hem))),
    )
    let best = 0.65,
      offset = 0,
      slope = 0
    const mean = chest.reduce((a, b) => a + b, 0) / chest.length
    const variance = chest.reduce((s, v) => s + (v - mean) ** 2, 0)
    if (variance < 0.32) return
    for (let rate = 7; rate <= 14; rate += 0.25) {
      for (let top = 0.81; top <= 0.97; top += 0.005) {
        let sum = 0,
          squares = 0,
          cross = 0
        for (let i = 0; i < chest.length; i++) {
          const tone = signal[bound(Math.round(256 * (top + rate * (i - 42) * 0.001)), 0, 256)]
          sum += tone
          squares += tone * tone
          cross += tone * (chest[i] - mean)
        }
        const contrast = squares - (sum * sum) / chest.length
        if (contrast < 0.32) continue
        const score = cross / Math.sqrt(variance * contrast)
        if (score > best) {
          best = score
          offset = top
          slope = rate
        }
      }
    }
    if (!slope) return
    // 在袖窿下平滑切换斜率，袖口仍落在实拍裁片的最后一道横纹上。
    const start = offset - 0.04 * slope
    const lower = start / (0.76 - cuff)
    return (y: number) => {
      const d = y - 0.76
      const arc = d < -0.011 ? 0 : d > 0.011 ? d : (d + 0.011) ** 2 / 0.044
      return bound((y - cuff) * lower + (slope - lower) * arc, 0, 0.996)
    }
  }
  // 平铺照片稍有倾斜就会让两肩的横纹在背缝错半行。沿缝线两侧的色带估计纵向偏移，
  // 将偏移量分给左右两片，纯色或低对比度时沿用原坐标。
  function shoulderOffset() {
    if (!c.striped) return 0
    const span = Math.min(8, Math.round(h * 0.013))
    const sample = (side: number, i: number) => {
      const p = body(side * 0.731, -1, (i / h - 0.145) / 0.843)
      return data[pixel(w * p.u, h * p.v) + 1] / 255
    }
    let best = Infinity,
      offset = 0
    for (let shift = -span; shift <= span; shift++) {
      let loss = 0
      for (let i = Math.ceil(h * 0.082); i < h * 0.183; i++) {
        loss += Math.abs(sample(-1, i + shift + 0.5) - sample(1, i + 0.5))
      }
      loss += 0.04 * Math.abs(shift)
      if (loss < best) {
        best = loss
        offset = shift
      }
    }
    return offset / (2 * h)
  }
  return {
    backOffset: shoulderOffset(),
    alignStripes,
    waistRatio: bound(waist / chest, 0.68, 1.23),
    hemRatio: bound(hem / chest, 0.73, 1.45),
    cuff: bound((left.cuff + right.cuff) / 2, 0.2, 0.48),
    collar,
    body,
    sleeve,
  }
}
