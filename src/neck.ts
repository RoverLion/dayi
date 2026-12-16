// 截面均位于摆姿前的人体坐标，长度以身高归一化。领边和颈部共用同一条测量射线。
export const neckCenter = (male: boolean) => (male ? -0.012 : -0.019)

const bump = (d: number) => Math.exp(-d * d)

export function neckRadius(h: number, forward: number, male: boolean) {
  // 以胸骨上缘为基点，颈椎越往上越靠前。斜方肌从颈侧向两肩展开，喉前保持平缓。
  const height = h - 0.846
  const root = Math.max(0, (0.851 - h) / 0.04)
  const nape = Math.max(0, (0.858 - h) / 0.05)
  const width = (male ? 0.0294 : 0.0252) + (male ? 0.024 : 0.021) * root ** 2.6
  const front = (male ? 0.0189 : 0.0143) + height * 0.104 + 0.0047 * root ** 3
  const back = (male ? -0.039 : -0.035) + height * 0.072 - 0.0061 * nape ** 2
  const depth = (front - back) * 0.5
  const offset = (front + back) * 0.5 - neckCenter(male)
  // 射线起点与椭圆中心并不重合，求前半轴的正交点。
  const lateral = Math.sqrt(Math.max(0, 1 - forward * forward))
  const a = (lateral / width) ** 2 + (forward / depth) ** 2
  const b = (forward * offset) / (depth * depth)
  const radius = (b + Math.sqrt(b * b + a * (1 - (offset / depth) ** 2))) / a
  // 胸锁乳突肌从耳后斜向胸骨，颈窝的浅凹与锁骨凸起相接。
  const tendon =
    bump((lateral * radius - 0.011 - 0.37 * (h - 0.818)) / 0.0047) * bump((forward - 0.69) / 0.46)
  const hollow = bump((h - 0.815) / 0.012) * bump(lateral / 0.28) * Math.max(0, forward)
  const throat = bump((h - 0.843) / 0.009) * bump(lateral / 0.22) * Math.max(0, forward)
  return radius + 0.00096 * tendon - 0.00145 * hollow + (male ? 0.00105 : 0.0004) * throat
}
