import { goods } from './engine.ts'
import { nearest, shapeDistance, type Raster, type Shape } from './vision.ts'

// 以受光中间调统计主色，避免深色皮面反光、鞋底阴影和提手空洞扭曲平均值。
function middleTone(raw: Raster, start: number) {
  const counts = new Uint32Array(256)
  const sums = new Float64Array(256 * 3)
  const { width, data } = raw
  let total = 0
  for (let i = start * width * 4; i < data.length; i += 4) {
    if (data[i + 3] < 150) continue
    const light = Math.round(data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1)
    for (let c = 0; c < 3; c++) sums[light * 3 + c] += data[i + c]
    counts[light]++
    total++
  }
  const tone = [0, 0, 0]
  let count = 0
  for (let i = 0, seen = 0; i < 256; i++) {
    seen += counts[i]
    if (seen < total * 0.22 || seen - counts[i] > total * 0.78) continue
    for (let c = 0; c < 3; c++) tone[c] += sums[i * 3 + c]
    count += counts[i]
  }
  return tone.map((v) => Math.round(v / Math.max(1, count)))
}

// 提手内的背景通常不与外缘相连。在包身明显较深时剔除孔内白底，连续数行变宽才视为包口。
export function bagBody(raw: Raster) {
  const { width, height, data } = raw
  const lower = middleTone(raw, Math.floor(height * 0.62))
  const whiteHole = Math.min(...lower) < 212
  const required = Math.max(1, Math.round(height * 0.025))
  let run = 0
  for (let y = 0; y < height * 0.72; y++) {
    let filled = 0
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 150) continue
      if (whiteHole && Math.min(data[i], data[i + 1], data[i + 2]) > 232) continue
      filled++
    }
    run = filled >= width * 0.58 ? run + 1 : 0
    if (run >= required) {
      const row = y + 1 - run
      return { start: row / height, tone: middleTone(raw, row) }
    }
  }
  return { start: 0, tone: lower }
}

// 仅在运动鞋脚背找到至少四道间隔相近的明暗交替时，估计系带和取色。兼容左右朝向。
function laceTone(raw: Raster, upper: number[]) {
  const { width, height, data } = raw
  if (height < 72 || width < 60) return
  const n = 64
  const rows = Array.from({ length: n }, (_, i) => Math.round((0.15 + 0.46 * i / n) * height))
  let best = 0
  let result: number[] | undefined
  for (const slope of [-1, -0.8, -0.6, -0.4, 0, 0.4, 0.6, 0.8, 1]) {
    for (let center = 0.32; center <= 0.7; center += 0.0125) {
      const column = rows.map((y) => {
        const x = Math.round(width * center + (y - 0.38 * height) * slope)
        if (x < 1 || x + 1 >= width) return
        const i = (y * width + x) * 4
        if (data[i - 1] < 180 || data[i + 3] < 180 || data[i + 7] < 180) return
        return [0, 1, 2].map((k) => (data[i - 4 + k] + data[i + k] * 2 + data[i + 4 + k]) / 4)
      })
      const light = column.map((v) => v ? v[0] * 0.3 + v[1] * 0.6 + v[2] * 0.1 : NaN)
      for (let step = 6; step <= 15; step++) {
        const half = Math.round(step / 2)
        for (let i = half; i + 3 * step + half < n; i++) {
          let score = 255, low = 255, high = 0
          for (let j = i; j <= i + 3 * step; j += step) {
            low = Math.min(low, light[j + half], light[j - half])
            high = Math.max(high, light[j + half], light[j - half])
            const valley = Math.min(light[j - 1], light[j], light[j + 1])
            score = Math.min(score, Math.min(light[j - half], light[j + half]) - valley)
          }
          if (!Number.isFinite(score) || high - low > 36 || score < 8 || score <= best) continue
          const tone = [0, 1, 2].map((c) =>
            Math.round((column[i + half]![c] + column[i + step + half]![c] + column[i + step * 2 + half]![c]) / 3),
          )
          if (tone.some((v, i) => Math.abs(v - upper[i]) > 72)) continue
          best = score
          result = tone
        }
      }
    }
  }
  return result
}

// 沿抠图下缘向内寻找外底和中底，先跳过地面阴影，再取各列中位色。
export function shoeColors(raw: Raster, sneaker = false) {
  const { width, height, data } = raw
  const sample = (amount: number) => {
    const channels: number[][] = [[], [], []]
    for (let x = Math.floor(width * 0.14); x < width * 0.86; x++) {
      const opaque = (y: number) => data[(y * width + x) * 4 + 3] > 180
      let y = height - 1
      while (y > 0 && !opaque(y)) y--
      if (y < height * 0.72) continue
      y -= Math.max(1, Math.round(amount * height))
      if (y < 0 || !opaque(y)) continue
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) channels[c].push(data[i + c])
    }
    if (channels[0].length < width * 0.15) return
    return channels.map((list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)])
  }
  const upper = middleTone(raw, 0)
  return { upper, outsole: sample(0.035), midsole: sample(0.105),
    laces: sneaker ? laceTone(raw, upper) : undefined }
}

function accessoryColor(tone: number[]) {
  const [r, g, b] = tone
  if (Math.max(...tone) - Math.min(...tone) < 19) {
    if (g <= 63) return '黑'
    if (g >= 206) return '白'
  }
  if (r > g + 28 && g > b + 16 && r < 180) return '棕'
  return nearest(tone)
}

export function matchSample(raw: Raster, shape: Shape, features: Shape[]) {
  const ranked = features
    .map((x, i) => ({ i, d: shapeDistance(x, shape) }))
    .sort((a, b) => a.d - b.d)
  const best = ranked[0]
  const ref = goods[best.i]
  if (ref.slot !== '包袋' && ref.slot !== '鞋履')
    return { ref, color: nearest(shape.tone), uncertain: best.d > 1.35 }

  // 仅在已识别的鞋或包内部按轮廓复核版型，避免白色低帮鞋或黑色运动鞋按颜色互换。
  const candidates = ranked
    .filter(({ i }) => goods[i].slot === ref.slot)
    .map(({ i }) => ({ i, d: shapeDistance(features[i], { ...shape, tone: features[i].tone }) }))
    .sort((a, b) => a.d - b.d)
  const tone = ref.slot === '包袋' ? bagBody(raw).tone : middleTone(raw, 0)
  return {
    ref: candidates[0].d > 1.35 ? ref : goods[candidates[0].i],
    color: accessoryColor(tone),
    uncertain: best.d > 1.35 || (candidates.length > 1 && candidates[1].d - candidates[0].d < 0.06),
  }
}
