export type Raster = { width: number; height: number; data: Uint8Array }
export type Shape = { aspect: number; profile: number[]; tone: number[] }
export const colors: Record<string, number[]> = {
  黑: [30, 29, 30],
  深灰: [75, 73, 73],
  浅灰: [162, 164, 167],
  白: [231, 229, 221],
  米白: [219, 204, 180],
  酒红: [130, 36, 46],
  红: [201, 54, 52],
  卡其: [182, 150, 115],
  咖啡: [95, 70, 55],
  浅蓝: [154, 185, 213],
  藏青: [43, 54, 80],
  蓝: [65, 115, 187],
  鼠尾草绿: [149, 162, 122],
  绿: [58, 109, 77],
  粉: [229, 159, 166],
  黄: [226, 180, 55],
  紫: [146, 95, 171],
}
export const dist = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + (x - b[i]) ** 2, 0)
export const nearest = (tone: number[]) =>
  Object.keys(colors).sort((a, b) => dist(tone, colors[a]) - dist(tone, colors[b]))[0]
export const shapeDistance = (a: Shape, b: Shape) =>
  Math.abs(Math.log(a.aspect / b.aspect)) * 4 +
  dist(a.profile, b.profile) * 2 +
  dist(a.tone, b.tone) / 42000

// 从四周寻找连通的背景，避免抹掉衣服内部的浅色图案。
export function segment(img: Raster, threshold = 32) {
  const { width: w, height: h, data } = img
  const px = (i: number) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]
  const corners = [px(0), px(w - 1), px(w * h - w), px(w * h - 1)]
  const bg = [0, 1, 2].map((i) => corners.map((c) => c[i]).sort((a, b) => a - b)[1])
  const mask = new Uint8Array(w * h)
  const q = new Int32Array(w * h)
  let front = 0,
    back = 0
  function add(i: number) {
    if (!mask[i] && dist(px(i), bg) <= threshold * threshold * 3) {
      mask[i] = 1
      q[back++] = i
    }
  }
  for (let i = 0; i < w; i++) {
    add(i)
    add(i + w * (h - 1))
  }
  for (let i = 0; i < h; i++) {
    add(i * w)
    add(i * w + w - 1)
  }
  while (front < back) {
    const i = q[front++]
    if (i % w) add(i - 1)
    if ((i + 1) % w) add(i + 1)
    if (i >= w) add(i - w)
    if (i + w < w * h) add(i + w)
  }
  let x1 = w,
    y1 = h,
    x2 = 0,
    y2 = 0,
    n = 0
  const tone = [0, 0, 0]
  for (let i = 0; i < w * h; i++)
    if (!mask[i]) {
      const x = i % w,
        y = Math.floor(i / w)
      x1 = Math.min(x, x1)
      y1 = Math.min(y, y1)
      x2 = Math.max(x, x2)
      y2 = Math.max(y, y2)
      n++
      for (let c = 0; c < 3; c++) tone[c] += data[i * 4 + c]
    }
  if (n < 0.015 * w * h) throw Error('背景和主体太接近，请降低抠图强度或换背景')
  const width = x2 - x1 + 1,
    height = y2 - y1 + 1
  const clipped = new Uint8Array(width * height * 4),
    profile = Array(12).fill(0) as number[]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y + y1) * w + x + x1
      if (mask[i]) continue
      clipped.set(data.subarray(i * 4, i * 4 + 4), (y * width + x) * 4)
      profile[Math.floor((y / height) * 12)] += 12 / width / height
    }
  return {
    shape: { aspect: width / height, profile, tone: tone.map((t) => Math.round(t / n)) },
    img: { width, height, data: clipped },
    coverage: n / (w * h),
  }
}

// 正侧面采样用于构造截面，不从宽松服装猜测身体围度。
export function sections(img: Raster) {
  const { width: w, height: h, data } = segment(img).img
  if (h / w < 1.3 || h / w > 6) throw Error('请使用纯色背景单人全身照，双手稍离身体')
  const rows = []
  for (let j = 0; j < 100; j++) {
    const y = Math.min(h - 1, Math.floor(((j + 0.5) * h) / 100))
    let left = w,
      right = 0,
      count = 0,
      r = 0,
      g = 0,
      b = 0
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x)
      if (!data[i + 3]) continue
      left = Math.min(left, x)
      right = x
      count++
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
    }
    rows.push({
      width: count ? (right - left + 1) / h : 0,
      rgb: [r, g, b].map((v) => Math.round(v / Math.max(1, count))),
    })
  }
  if (rows.filter((r) => r.width > 0).length < 90)
    throw Error('人物轮廓不完整，请换一张光线均匀的全身照')
  return rows
}
