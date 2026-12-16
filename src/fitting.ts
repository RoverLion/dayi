import type { Garment, Slot } from './engine'
import type { Raster } from './vision'
import type { Figure } from './tailor'

export const patterns = {
  上衣: ['长袖', '短袖', '无袖'],
  下装: ['长裤', '阔腿裤', '短裤', '半身裙'],
  连衣裙: ['短袖长裙', '无袖长裙', '长袖长裙', '短款连衣裙'],
  外套: ['短外套', '长外套'],
  鞋履: ['低帮鞋', '运动鞋', '短靴'],
  包袋: ['手提包', '托特包'],
} as const
export type Pattern = (typeof patterns)[Slot][number]

export function inferPattern(slot: Slot, name: string, aspect = 0): Pattern {
  switch (slot) {
    case '上衣':
      return /背心|无袖|吊带/.test(name)
        ? '无袖'
        : /短袖|T恤/i.test(name) || aspect > 1.24
        ? '短袖'
        : '长袖'
    case '下装':
      return /裙/.test(name)
        ? '半身裙'
        : /短裤|五分/.test(name)
        ? '短裤'
        : /宽松|阔腿/.test(name)
        ? '阔腿裤'
        : '长裤'
    case '外套':
      return /风衣|大衣|长款/.test(name) || (aspect > 0 && aspect < 0.63) ? '长外套' : '短外套'
    case '连衣裙':
      return /短款|短裙/.test(name)
        ? '短款连衣裙'
        : /长袖/.test(name)
        ? '长袖长裙'
        : /无袖|吊带/.test(name)
        ? '无袖长裙'
        : '短袖长裙'
    case '鞋履':
      return /靴/.test(name) ? '短靴' : /跑|运动|球鞋/.test(name) ? '运动鞋' : '低帮鞋'
    case '包袋':
      return /托特/.test(name) ? '托特包' : '手提包'
  }
}
export function patternOf(g: Garment) {
  const options: readonly string[] = patterns[g.slot]
  return g.pattern && options.includes(g.pattern) ? g.pattern : inferPattern(g.slot, g.name)
}

// 连衣裙占上下两个位置，外套、鞋和包始终单独保留。
export function dress(current: Garment[], item: Garment) {
  if (item.laundry) return current
  return [
    ...current.filter(
      (g) =>
        g.slot !== item.slot &&
        g.id !== item.id &&
        !(item.slot === '连衣裙' && (g.slot === '上衣' || g.slot === '下装')) &&
        !(g.slot === '连衣裙' && (item.slot === '上衣' || item.slot === '下装')),
    ),
    item,
  ]
}
export const bound = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

// 无尺码表时使用固定样衣估值，单位厘米。换模特或调体型不会改变同件衣服的裁片尺寸。
export function garmentFit(f: Figure, g: Garment) {
  const size = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'].indexOf(
    g.size?.trim().toUpperCase() ?? '',
  )
  const grade = size < 0 ? 0 : size - 2
  const coat = g.slot === '外套',
    dress = g.slot === '连衣裙',
    skirt = patternOf(g) === '半身裙'
  const women = g.cut === '女装'
  const reference = {
    chest: (coat ? 115 : dress ? 92 : women ? 94 : g.asset === 1 ? 106 : 102) + grade * 4,
    waist:
      (coat ? 107 : dress || skirt ? 74 : g.slot === '下装' ? 82 : women ? 84 : 94) + grade * 4,
    hip: (coat ? 121 : dress || skirt ? 107 : women ? 98 : g.asset === 7 ? 110 : 102) + grade * 4,
    shoulder: (coat ? 46 : women ? 39 : 44) + grade,
    height: (women ? 168 : 173) + grade * 2,
    inseam: (women ? 79 : 81) + grade,
  }
  return {
    reference,
    ease: {
      chest: reference.chest - f.fit.chest,
      waist: reference.waist - f.fit.waist,
      hip: reference.hip - f.fit.hip,
      shoulder: reference.shoulder - f.fit.shoulder,
      height: reference.height - f.height,
      inseam: reference.inseam - f.fit.inseam,
    },
  }
}

// 统计抠图每一行的布料范围、左右裤腿间的空隙及颜色，避开半透明边缘。
export function measureCloth(raw: Raster) {
  const { width: w, height: h, data } = raw
  const rows: { left: number; right: number; middle: boolean }[] = []
  const tone = [0, 0, 0]
  let count = 0
  for (let y = 0; y < h; y++) {
    let lo = w,
      hi = -1,
      mid = false
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (data[i + 3] < 150) continue
      lo = Math.min(lo, x)
      hi = x
      if (Math.abs(x / w - 0.5) < 0.025) mid = true
      count++
      for (let c = 0; c < 3; c++) tone[c] += data[i + c]
    }
    rows.push(
      hi < 0
        ? { left: 0, right: 1, middle: false }
        : { left: lo / w, right: (hi + 1) / w, middle: mid },
    )
  }
  const at = (v: number) => rows[bound(Math.floor(v * h), 0, h - 1)]
  const span = (from: number, to: number) => {
    const widths = rows
      .slice(Math.floor(from * h), Math.ceil(to * h))
      .map((r) => r.right - r.left)
      .sort((a, b) => a - b)
    return widths[Math.floor(widths.length / 2)] || 1
  }
  const cuffs = span(0.68, 0.85),
    bust = span(0.24, 0.36),
    waist = span(0.36, 0.46)
  // 只有横跨衣身、反复明暗交替的条纹才延续到背面，避免把图案和门襟复制过去。
  let last = 0,
    stripes = 0
  for (let y = 0.16; y < 0.96; y += 0.008) {
    const sample = [0.37, 0.43, 0.5, 0.57, 0.63].map((x) => {
      const index = (Math.floor(y * h) * w + Math.floor(x * w)) * 4
      return data[index + 3] > 150 ? data[index + 1] : 128
    })
    if (Math.max(...sample) - Math.min(...sample) > 65) continue
    const lum = sample.reduce((a, b) => a + b) / sample.length
    if (Math.abs(lum - last) > 86) {
      stripes++
      last = lum
    }
  }
  return {
    striped: stripes >= 8,
    raw,
    tone: tone.map((v) => v / Math.max(1, count)),
    at,
    cuffs,
    bust,
    waist,
    aspect: w / h,
    openLegs:
      rows.slice(Math.floor(h * 0.62), Math.ceil(h * 0.9)).filter((r) => !r.middle).length >
      h * 0.16,
  }
}
export type Cloth = ReturnType<typeof measureCloth>

export function recognizeCut(slot: Slot, name: string, img: Raster): Pattern {
  const c = measureCloth(img)
  if (slot === '上衣' && c.cuffs < c.bust * 0.77) return '短袖'
  if (slot === '下装' && c.openLegs)
    return c.aspect > 0.78 ? '短裤' : c.cuffs > c.bust * 1.14 ? '阔腿裤' : '长裤'
  if (slot === '下装' && c.cuffs > c.bust * 1.22 && c.aspect > 0.48) return '半身裙'
  return inferPattern(slot, name, c.aspect)
}
