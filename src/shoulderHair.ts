import { strandMap } from './hairStyle.ts'
import { calculateNormals, joinBackSeams, vertexFloats, type Mesh } from './tailor.ts'

const { sin, cos, PI } = Math
function ramp(t: number) {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}

// 在摆姿之前，沿左侧肩颈、衣领及前胸采样朝向镜头的一层表面。单位是身高的千分之一。
function shoulderDepth(meshes: Mesh[]) {
  const depth = new Float32Array(64 * 32)
  for (const { slot, vertices: v } of meshes) {
    if (!['人体', '上衣', '外套', '连衣裙'].includes(slot)) continue
    for (let i = 0; i < v.length; i += vertexFloats) {
      const x = Math.round(-v[i] * 200)
      const y = Math.round((v[i + 1] - 0.1) * 200)
      if (x < 3 || x > 26 || y < 0 || y > 51 || v[i + 2] <= 0) continue
      const cell = 32 * y + x
      depth[cell] = Math.max(depth[cell], v[i + 2] * 1000)
    }
  }
  return (x: number, h: number) => {
    const cell = Math.round(-x / 5) + 32 * Math.round((h - 600) / 5)
    let z = 0
    for (let row = -1; row <= 1; row++)
      for (let col = -1; col <= 1; col++)
        z = Math.max(z, depth[cell + row * 32 + col])
    return z
  }
}

// 发根埋在耳后的原发网中，沿颈侧绕到肩前。发束长短错开，最外层留几缕较细的弯发。
function frontLocks(meshes: Mesh[]): Mesh {
  const surface = shoulderDepth(meshes)
  const vertices: number[] = [], indices: number[] = [], seams: number[] = []
  const rows = 48
  for (let lock = 0; lock < 19; lock++) {
    const wisp = lock >= 11
    // 把厚发束背面的细分留给外层碎发。四缕沿轮廓散开，四缕交错掠过主发束。
    const loose = lock >= 15
    const cols = wisp ? 5 : 9
    const side = loose ? (lock - 16.5) * 0.47
      : wisp ? (lock % 2 ? -1 : 1) * (1.06 + 0.07 * (lock - 11)) : (lock - 5) / 5
    const phase = lock * 2.4
    const bend = 1.6 + 1.35 * sin(phase)
    const taper = 0.59 + 0.085 * cos(phase * 1.3)
    const length = 217 - 18 * side ** 2 + 12 * sin(phase) + 8 * cos(lock * 3.7)
    const line = Array.from({ length: rows + 1 }, (_, j) => {
      const u = j / rows
      const h = 921 - length * u
      const fall = ramp((885 - h) / 175)
      const fan = ramp((918 - h) / 94)
      const sweep = (15 + 6 * sin(phase)) * ramp((767 - h) / 76)
      const tip = (8 * cos(phase) - 4) * ramp((u - 0.86) / 0.14)
      const wave = fan * sin(13 * u + phase) * (loose ? 5.2 : bend)
      const x = -35 - 10 * ramp((921 - h) / 44) - 14 * fall - sweep + tip + wave
        + side * (4 + 11 * fan) + 2.1 * sin(7 * u + phase) + 2.6 * sin(10 * u)
      const root = -34 + 44 * ramp((925 - h) / 79)
        + 13 * ramp((side + 0.6) / 1.6) * ramp((h - 810) / 67)
      const z = h > 855 ? root : Math.max(root, surface(x, h) + 4.2, surface(-57, h) - 1.5)
      return { x, h, z }
    })
    // 高领和厚外套向上托起发束，分散局部曲率，避免发梢跟着纽扣和织纹折弯。
    for (let i = rows - 1; i >= 0; i--)
      line[i].z = Math.max(line[i].z, line[i + 1].z - 1.68 * length / rows)
    for (let i = 1; i <= rows; i++)
      line[i].z = Math.max(line[i].z, line[i - 1].z - 0.37 * length / rows)
    for (let pass = 0; pass < 12; pass++) {
      const depths = line.map(({ z }) => z)
      for (let j = 1; j < rows; j++)
        line[j].z = (depths[j - 1] + 2 * depths[j] + depths[j + 1]) * 0.25
    }
    for (let j = 0; j <= rows; j++) {
      const u = j / rows
      const { x, h, z } = line[j]
      const a = line[Math.max(0, j - 1)], b = line[Math.min(rows, j + 1)]
      const dx = b.x - a.x, dy = b.h - a.h, dz = b.z - a.z
      const norm = Math.hypot(dx, dy, dz)
      const radius = (wisp ? 0.73 + 0.23 * cos(phase) : 4.4 + 1.2 * cos(phase))
        * (0.5 + 0.5 * ramp(u / 0.24)) * (1 - 0.96 * ramp((u - taper) / (1 - taper)))
      const lift = 2.9 + 2.3 * sin(phase + 6 * u) + 3 * cos(phase) * ramp((h - 800) / 68)
        + (loose ? 4.3 * ramp((u - 0.24) / 0.3) : 0)
      // 把贴图接缝转到背面，随肩头弯曲扭转截面，避免正面出现平行的直线高光。
      const twist = -PI / 2 + 0.55 * sin(7 * u + phase)
      const start = vertices.length / vertexFloats
      for (let k = 0; k <= cols; k++) {
        const t = (k === 0 ? 0 : k === 1 ? cols : k - 1) / cols
        const theta = 2 * PI * t + twist
        const across = radius * cos(theta)
        const depth = radius * 0.64 * sin(theta) + 0.32 * across
        vertices.push(
          (x + across) / 1000, h / 1000 - 0.5, (z + lift + depth) / 1000,
          0, 0, 0, dx / norm, dy / norm, dz / norm,
          0.05 * lock + (wisp ? 0.009 : 0.035) * t, u * 0.81, 1, 0.78 * ramp((u - taper) / (1 - taper)),
        )
      }
      seams.push(start + 1)
      if (!j) continue
      for (let i = 0; i < cols; i++) {
        const p = start + (i === 0 ? 0 : i + 1), q = start + (i === cols - 1 ? 1 : i + 2)
        const r = p - cols - 1, s = q - cols - 1
        indices.push(r, p, q, r, q, s)
      }
    }
  }
  const points = Float32Array.from(vertices), seams16 = Uint16Array.from(seams)
  calculateNormals(points, indices)
  joinBackSeams(points, seams16)
  return {
    slot: '肩前发束', material: 'hair', vertices: points, indices: Uint16Array.from(indices),
    backSeams: seams16, texture: strandMap(),
  }
}

export function shoulderHair(meshes: Mesh[]) {
  const hair = meshes.find((m) => m.material === 'hair' && m.slot === '头发')
  if (!hair || hair.shortHair || (hair.hairStyle && hair.hairStyle !== '原发型')) return meshes
  if (meshes.some((m) => m.slot === '肩前发束')) return meshes
  return [...meshes, frontLocks(meshes)]
}
