import type { Raster } from './vision'

type SkinTone = [number, number, number]

// 预设头像图集按眼位标定。对称取样两颊和前额，避免把唇色、眼影和单侧灯光带到全身。
export function portraitTone(atlas: Raster | undefined, male: boolean): SkinTone {
  const fallback: SkinTone = male ? [201, 163, 146] : [212, 175, 160]
  if (!atlas || atlas.width !== 1536 || atlas.height !== 1024) return fallback
  const total: SkinTone = [0, 0, 0]
  const center = male ? 1155 : 391
  let count = 0
  for (const [dx, y] of [
    [57, 297],
    [137, 532],
    [144, 574],
  ]) {
    for (const sign of [-1, 1]) {
      for (let i = -12; i <= 12; i += 3)
        for (let j = -12; j <= 12; j += 3) {
          const k = 4 * ((y + j - (male ? 25 : 0)) * atlas.width + center + sign * dx + i)
          if (atlas.data[k + 3] < 220) continue
          for (let c = 0; c < 3; c++) total[c] += atlas.data[k + c]
          count++
        }
    }
  }
  if (!count || !total.every((value) => value > 0)) return fallback
  return [total[0] / count, total[1] / count, total[2] / count]
}

// 原人体的胸颈和手臂来自不同的漫反射区域。以各区域的中性色消除原色偏，
// 保留肌理、关节和指甲的局部明暗，再以当前脸模的皮肤为共同基色。
export function skinPalette(tone: SkinTone, male: boolean) {
  const trunk = male ? [212, 174, 148] : [223, 182, 151]
  const limb = male ? [201, 157, 128] : [216, 172, 138]
  const handDelta = male ? [-7, -8, -1] : [0, 2, 12]
  return (v: Float32Array, start: number, arm: number, height: number) => {
    const hand = Math.min(1, Math.max(0, (0.51 - height) / 0.048)) * arm
    const r = (v[start] * 255) / (trunk[0] + arm * (limb[0] - trunk[0]) + hand * handDelta[0])
    const g = (v[start + 1] * 255) / (trunk[1] + arm * (limb[1] - trunk[1]) + hand * handDelta[1])
    const b = (v[start + 2] * 255) / (trunk[2] + arm * (limb[2] - trunk[2]) + hand * handDelta[2])
    const energy = 0.25 * r + 0.6 * g + 0.15 * b
    const balance = 0.63 * energy
    // 颊色含有局部红润和柔光。越过下颌逐渐还原中性底色，保留手背与指腹的色差。
    const t = Math.min(1, Math.max(0, (0.866 - height) / 0.068))
    const chest = t * t * (3 - 2 * t)
    const lift = male ? 0.033 : 0.014
    const gain = (1 + lift - (lift + 0.047) * chest) / 255
    v[start] = tone[0] * (balance + 0.37 * r) * gain * (1 - 0.016 * (1 - chest))
    v[start + 1] = tone[1] * (balance + 0.37 * g) * gain
    v[start + 2] =
      tone[2] * (balance + 0.37 * b) * gain * (1 - (male ? 0.007 : 0.023) * (0.5 + 0.5 * chest))
  }
}

// 三个通道依次为细密毛孔、较小皮纹和缓慢变化的皮下血色。仅在创建渲染器时生成，
// 各层在边缘循环，缩远时由多级纹理过滤，转台每帧复用同一张表。
export function skinGrain() {
  const size = 128
  const data = new Uint8Array(size * size * 4)
  let seed = 83712
  const sample = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24
  const scales = [size, 42, 13]
  for (let layer = 0; layer < scales.length; layer++) {
    const grid = scales[layer]
    const map = Uint8Array.from({ length: grid * grid }, sample)
    const read = (x: number, y: number) => map[(y % grid) * grid + (x % grid)]
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x * grid) / size,
          v = (y * grid) / size
        const a = Math.floor(u),
          b = Math.floor(v),
          s = u - a,
          t = v - b
        const top = read(a, b) * (1 - s) + read(a + 1, b) * s
        const bottom = read(a, b + 1) * (1 - s) + read(a + 1, b + 1) * s
        const k = (y * size + x) * 4
        data[k + layer] = Math.round(top * (1 - t) + bottom * t)
        data[k + 3] = 255
      }
  }
  return { width: size, height: size, data }
}
