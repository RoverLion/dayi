import { bound } from './fitting.ts'
import type { Figure } from './tailor'
import type { createTee } from './tee'

type Section = [number, number, number, number?, number?]
type Flat = ReturnType<typeof createTee>
const mix = (a: number, b: number, t: number) => a + (b - a) * t

// 用身高归一化后的胸、腰、臀、肩相对各自基础骨架估算臂围，手填尺寸和扫描结果共用。
// 腰臀同时参与，避免单纯宽肩或胸围变化就把整条胳膊等比放大。
export function upperArmBuild(f: Figure) {
  const { male, ch, wa, hip, sh } = f
  const h = male ? 178 : 168
  const chest = (ch * h * 5.52) / (male ? 97 : 85) - 1
  const waist = (wa * h * 5.52) / (male ? 80 : 67) - 1
  const pelvis = (hip * h * 5.52) / (male ? 96 : 93) - 1
  const shoulders = (sh * h * 2) / (male ? 44 : 37) - 1
  const change = 0.38 * chest + 0.24 * waist + 0.2 * pelvis + 0.16 * shoulders
  return bound(change < 0 ? change * 0.68 : change, -0.095, 0.32)
}

export function forearmBuild(f: Figure) {
  return upperArmBuild(f) * 0.69
}

// 由手腕向肩峰连续采样。肘窝保留骨点，前臂肌腹和上臂在同一条曲线上过渡。
export function armVolume(f: Figure) {
  const upper = upperArmBuild(f)
  const lower = forearmBuild(f)
  const smooth = (a: number, b: number, y: number) => {
    const t = bound((y - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
  }
  return (y: number) => {
    const forearm = lower * (0.54 * smooth(0.474, 0.535, y) + 0.46 * smooth(0.496, 0.585, y))
    const elbow = 1 - 0.1 * Math.exp(-(((y - 0.632) / 0.019) ** 2))
    return mix(forearm, upper, smooth(0.607, 0.695, y)) * elbow * smooth(0.8, 0.722, y)
  }
}

// 短袖和基础打底衫共用躯干原型。净围度决定支撑面，侧面的薄棉余量不应再叠加整圈的胸腰差。
export function torsoBlock(
  f: Figure,
  cut: Flat | undefined,
  gap: { chest: number; waist: number; hip: number },
  layered: boolean,
) {
  const { ch, wa, cd, wd, sh, hd, hip, male } = f
  // 将样衣周长余量分配到前、后和两侧。平铺袖口、下摆的宽度不能算到腰围里。
  const room = (cm: number) => bound(cm / (f.height * 5.52), 0, 0.025)
  const ease = (layered ? 0.12 : 0.28) * room(gap.chest)
  const bust = Math.max(ch, wa * 0.96) + 0.0024 + ease
  const bustDepth = cd * (male ? 0.937 : 0.929) + 0.0015 + ease * 0.46
  const ratio = cut?.waistRatio ?? 0.89
  const waist = Math.max(
    wa + 0.005 + room(gap.waist) * (layered ? 0.18 : 0.25),
    mix(wa, bust, bound(0.435 + (ratio - 0.95) * 0.62, 0.16, 0.68)),
  )
  const waistDepth = Math.max(
    wd + 0.0025 + 0.13 * room(gap.waist),
    bustDepth * (male ? 0.875 : 0.84),
  )
  const hemRoom =
    0.0025 + 0.014 * bound((cut?.hemRatio ?? 1) - 1, -0.1, 0.35) + room(gap.hip) * 0.12
  const bottom = Math.max(waist + 0.004, hip + hemRoom)
  const depth = Math.max(waistDepth + 0.003, hd + 0.004 + hemRoom * 0.52)
  const underarm = Math.max(bust, f.arm(0.724) - 0.02)
  const upper = Math.max(underarm * 0.96, sh * 0.902)
  const shoulder = Math.max(upper, sh * 0.957)
  // 横截面的深度中心从胯骨略后移到前胸，再顺着锁骨向颈根回收。
  const ribs: Section[] = [
    [0.638, waist, waistDepth, 0, -0.001],
    [0.673, mix(waist, underarm, 0.47), mix(waistDepth, bustDepth, 0.4), 0, male ? -0.002 : 0.0005],
    [
      0.705,
      mix(waist, underarm, 0.89),
      mix(waistDepth, bustDepth, male ? 0.81 : 0.945),
      0,
      male ? -0.004 : 0.002,
    ],
    [0.728, underarm, bustDepth, 0, male ? -0.005 : 0.003],
    [0.75, upper, bustDepth - 0.0025, 0, male ? -0.004 : 0.002],
    [
      0.775,
      mix(upper, shoulder, 0.58),
      mix(bustDepth, 0.052, male ? 0.26 : 0.44),
      0,
      male ? -0.002 : 0,
    ],
    [0.798, shoulder + 0.002, mix(bustDepth, 0.052, 0.66), 0, -0.003],
    [0.812, shoulder * 0.988, 0.054, 0, -0.0035],
    [0.825, shoulder * 0.853, 0.048, 0, -0.002],
    [0.838, sh * 0.584, 0.043],
  ]
  const cuff = bound(0.799 - (cut?.cuff ?? 0.32) * 0.331, 0.656, 0.699)
  return { waist, waistDepth, bottom, depth, ribs, cuff }
}
