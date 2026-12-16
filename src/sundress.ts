import type { Garment } from './engine'
import type { Mesh } from './tailor'

// 仅使用已确认的款式，其他连衣裙和自选裁片继续使用各自的网格。
export const squareDress = (g?: Garment) =>
  g?.asset === 15 && !g.photo && g.slot === '连衣裙' && (!g.pattern || g.pattern === '短袖长裙')

const bell = (x: number, w: number) => Math.exp(-((x / w) ** 2))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 上胸片由椭圆截面收进方领，四角共用圆角曲线；前后缘内折，肩带沿锁骨向上过渡。
export function squareNeck(
  p: { x: number; y: number; z: number; paint: number; shade: number },
  x: number,
  z: number,
  h: number,
  shoulder: number,
  male: boolean,
) {
  if (h <= 0.736) return
  const r = (x ** 16 + z ** 16) ** (-1 / 16)
  const u = x * r
  const v = z * r
  const front = Math.max(0, v)
  const back = Math.max(0, -v)
  const width = Math.max(0.047, Math.min(0.06, 0.49 * shoulder))
  const edgeZ =
    -0.016 + front * (0.049 - 0.002 * u * u) - back * ((male ? 0.027 : 0.033) - 0.0035 * u * u)
  const edgeY = (male ? 0.82 : 0.815) - front ** 2 * 0.041 - back ** 2 * 0.002
  const t = smooth(0.736, 0.84, h)
  const turn = smooth(0.842, 0.849, h)
  const rim = bell(h - 0.844, 0.0023)
  const hLift = (1 - turn) * 0.005 + rim * 0.0013
  const outer = (1 - smooth(0.816, 0.841, h)) * smooth(0.755, 0.813, h)
  p.x = lerp(p.x, u * (width + hLift), t) + x * 0.023 * outer
  p.z = lerp(p.z, edgeZ + v * (hLift - 0.002 * turn), t) + z * 0.01 * outer
  // 肩带跨过锁骨后向后背顺势落下，前片方领的直边高度不变。
  const strap =
    smooth(0.035, 0.056, Math.abs(p.x)) *
    smooth(0.094, 0.064, Math.abs(p.x)) *
    smooth(0.761, 0.809, h)
  p.y = lerp(p.y, edgeY + 0.002 * u * u + 0.001 * rim - 0.003 * turn, t)
  p.y +=
    strap *
    (0.0067 * bell(p.z + 0.022, 0.015) - 0.003 * bell(p.z - 0.003, 0.019) - 0.009 * back * back)
  p.y -= 0.002 * turn * smooth(0.038, 0.053, Math.abs(p.x))
  p.shade *= 1 - 0.15 * bell(h - 0.84, 0.0016) - 0.19 * turn + 0.055 * rim
  p.paint *= 1 - 0.84 * t
}

// 胸前竖向抽褶收进弹力腰节。下摆从拼缝处重新放量，褶向独立于上片。
export function gatherDress(mesh: Mesh, s: number) {
  const v = mesh.vertices,
    uv = mesh.clothUV!
  const seamY = lerp(uv[1], 0.778, 0.332)
  for (let i = 0, j = 0; i < v.length; i += s, j += 3) {
    const x = v[i],
      z = v[i + 2],
      y = uv[j + 1]
    const sleeve = i >= (mesh.sleeveOffset ?? Infinity)
    if (sleeve) {
      const puff = bell(y - 0.742, 0.05)
      const roll = bell(y - 0.692, 0.006)
      const fold =
        Math.cos(uv[j] * 302 + Math.sin(y * 69)) *
        (bell(y - 0.704, 0.025) + 0.62 * bell(y - 0.791, 0.027))
      const amount = 0.0087 * puff - 0.003 * roll + 0.0028 * fold
      v[i] += amount * v[i + 3]
      v[i + 2] += amount * v[i + 5]
      v[i + 12] *= 1 + 0.118 * fold - 0.14 * roll
    } else {
      const a = Math.atan2(x, z)
      const seam = seamY + 0.004 * Math.sin(5 * a + 0.23)
      const skirt = smooth(0.631, 0.586, y)
      const low = smooth(seam + 0.003, seam - 0.021, y)
      const line = bell(y - seam, 0.004)
      const waist = smooth(0.603, 0.614, y) * smooth(0.654, 0.641, y)
      const bodice = smooth(0.629, 0.657, y) * smooth(0.836, 0.793, y)
      const gatherings = bell(y - 0.651, 0.027) + bell(y - 0.811, 0.025)
      const wave = Math.cos(25 * a + 0.49 * Math.sin(7 * a + 3 * y) + 1.7 * y)
      const flounce = Math.sin(33 * a - 0.71 * Math.sin(5 * a) + 2.2 * y)
      const folds = Math.sin(
        36 * a + 0.58 * Math.sin(9 * a + 11 * y) + 0.4 * Math.cos(13 * y + 4 * a),
      )
      const thread = Math.sin(78 * a + 0.21 * Math.cos(16 * y))
      const row = Math.cos(838 * y + 0.6 * thread)
      const ripple =
        skirt *
        ((0.0034 + 0.0025 * bell(y - 0.585, 0.053)) * wave + 0.0058 * flounce * low + 0.0021 * line)
      const smock = waist * (0.0009 * thread + 0.00046 * row - 0.0024)
      const lift = ripple + smock + bodice * folds * (0.0017 + 0.0017 * gatherings)
      v[i] += Math.sin(a) * lift
      v[i + 2] += Math.cos(a) * lift
      v[i + 12] *=
        1 +
        skirt * (0.072 * wave + 0.094 * flounce * low - 0.235 * line) +
        waist * (0.092 * thread + 0.06 * row) -
        0.103 * bell(y - 0.61, 0.003) +
        bodice * folds * (0.062 + 0.071 * gatherings)
    }
    // 在前幅保留本款原图的棉麻色差，避免整张衣服的轮廓被重复映射到袖口和领边。
    v[i + 11] *= sleeve ? 0.29 : 0.33
  }
}
