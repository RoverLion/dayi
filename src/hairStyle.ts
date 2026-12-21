import type { Human, Model } from './human'
import { calculateNormals, joinBackSeams, vertexFloats, type Mesh } from './tailor.ts'

export type HairStyle = '原发型' | '低马尾' | '齐肩短发' | '盘发' | '短寸' | '蓬松短发'
type Point = [number, number, number]
type Surface = (angle: number, t: number, lift?: number) => Point
const { sin, cos, PI } = Math

function ramp(t: number) {
  const k = Math.max(0, Math.min(1, t))
  return k * k * (3 - 2 * k)
}

// 与发丝共用以身高千分之一为单位的坐标系。后脑保留原有包覆量，避免露出发网下的头皮。
export function shapeHair(style: HairStyle, x: number, y: number, z: number): Point {
  if (style === '齐肩短发') {
    const cut = ramp((905 - y) / 57)
    return [x * (1 - 0.055 * cut), y - 20 * cut, z + 7 * cut]
  }
  const top = ramp((y - 939) / 61),
    front = ramp((z - 14) / 45) * ramp((y - 941) / 30)
  if (style === '短寸') {
    // 前额向发根梳起，按头骨外侧的椭球压缩偏分发束，后颈和耳后保留原始发脚。
    const turn = 0.118 * ramp((z + 6) / 35) * ramp((y - 916) / 25)
    const dy = (y - 940) * cos(turn) + (z + 6) * sin(turn)
    const dz = (z + 6) * cos(turn) - (y - 940) * sin(turn)
    const radius = Math.hypot(x / 45.2, dy / 60, dz / 65.5)
    const squeeze = 1 - 0.91 * ramp((y - 913) / 29) * (1 - 1 / Math.max(1, radius))
    return [
      x * squeeze,
      940 + dy * squeeze,
      dz * squeeze - 6 - 1.6 * ramp(-z / 31) * ramp((y - 890) / 47),
    ]
  }
  if (style === '蓬松短发')
    return [
      x * (1 + 0.085 * ramp((y - 915) / 44)) - top * 5,
      y + top * (9.4 + 1.3 * sin(x * 0.34 + z * 0.08)) + 3 * front,
      z + front * 4 - top * 1.2,
    ]
  return [x, y, z]
}

// 以发结为极点向四周梳理。外圈通过额角、鬓角、耳轮和后颈，纵向参数也是发丝的流向。
const hairline = [151, 153, 152, 148, 144, 138, 132, 122, 111, 106, 103, 87, 73, 64, 60, 57, 56]
function cap(pony: boolean): Surface {
  return (a, t, lift = 0) => {
    const n = (Math.acos(cos(a)) * 16) / PI
    const i = Math.min(15, Math.floor(n))
    const limit = hairline[i] + (hairline[i + 1] - hairline[i]) * (n - i)
    const theta = (t * (limit + 0.7 * sin(8 * a) + 0.38 * cos(17 * a)) * PI) / 180
    const c = cos(theta)
    const sweep = (pony ? 0.735 : -0.52) * Math.max(0, c) ** 2
    const flow = a + 0.105 * sin(theta * 2 + 0.4) + 0.047 * sin(a * 3) * sin(theta)
    const dx = sin(flow) * sin(theta),
      dy = cos(flow) * sin(theta)
    const ridge =
      (0.43 * cos(18 * a - 2.2 * t) + 0.14 * sin(34 * a + 5 * t) + 0.28 * sin(9 * a + t)) *
      sin(theta)
    const edge = ramp((t - 0.87) / 0.13)
    const r = lift + ridge - 3.2 * edge
    const y = 941 + (60 + r) * (dy * cos(sweep) - c * sin(sweep))
    // 发际靠额头逐渐变薄，正中的前额比额角平坦。保留额角外侧的蓬松厚度。
    const forehead = ramp((1.18 - Math.abs(a)) / 1.12)
    const z = -(63 + r) * (dy * sin(sweep) + c * cos(sweep)) - 4.2 * forehead * edge
    const ear = Math.exp(-(((y - 919) / 17) ** 2 + (z / 13) ** 2))
    return [dx * (48 + r - 10 * ear), y, z]
  }
}

// 从额角抽出一小束发片遮住耳前的硬边，末端贴着面颊渐细。
function temple(side: number): Surface {
  return (a, t) => {
    const sweep = 1 - (1 - t) ** 3
    const curl = ramp((t - 0.56) / 0.44)
    const taper = 0.08 + 0.92 * (1 - ramp((t - 0.25) / 0.75))
    const x = side * (23 + 20 * sweep - 1.8 * curl + 0.85 * sin(7 * t))
    const z = 42 - 29 * sweep + 2.5 * curl + 1.9 * sin(6 * t)
    return [
      x + cos(a) * 2.3 * taper,
      967 - (56 + side * 1.4) * t + 2 * curl * sin(3 * a),
      z - sin(a) * (7.2 + 0.64 * cos(a * 4)) * taper,
    ]
  }
}
// 发束从颈后结点向一侧落下，正面可见耳后的低马尾。截面沿局部切线转动，避免转弯时挤扁。
function tailCenter(t: number): Point {
  const x = -42 * (1 - Math.exp(-10 * t * t)) + 5 * ramp(t / 0.52) * sin(8 * t + 0.8)
  const y = 900 - 145 * t + 20 * (1 - Math.exp(-7 * t))
  const z = -35 - 57 * (1 - (1 - t) ** 5) + 4 * sin(t * 8)
  return [x, y, z]
}
const ponytail: Surface = (a, t, lift = 0) => {
  const [x, y, z] = tailCenter(t)
  const [dx, dy, dz] = direction(tailCenter(t - 0.001), tailCenter(t + 0.001))
  const length = Math.hypot(dy + dz, dx, dx)
  const side = -(dy + dz) / length,
    tilt = dx / length
  const flow = a + 0.39 * sin(5 * t) + 0.42 * t
  const tip = ramp((t - 0.49) / 0.51)
  const width = 9 - 3.2 * ramp(t / 0.09) + 11.6 * ramp((t - 0.09) / 0.32) - 13 * tip
  // 发圈以下分成弧度和长度不同的发绺，逐渐收尖。
  const loose = ramp((t - 0.13) / 0.3)
  const locks =
    loose * (0.15 * cos(5 * a + 2.6 * t) + 0.1 * sin(8 * a - 2.4 * t) + 0.07 * sin(3 * a + 7 * t))
  const radius = width * (1 + locks) + lift + 0.54 * cos(10 * a + 4 * t) + 0.6 * sin(6 * a - t)
  const u = radius * cos(flow),
    v = radius * sin(flow) * 0.86
  const fringe = tip * (2.5 * sin(7 * a) + 1.5 * cos(3 * a))
  return [
    x + u * side + v * tilt * (dz - dy),
    y + u * tilt + v * (tilt * dx - side * dz) + fringe,
    z + u * tilt + v * (side * dy - tilt * dx),
  ]
}
// 发圈与马尾共享轴线和收束截面，前后两缘向内卷，避免出现平切的断面。
const band: Surface = (a, t) =>
  ponytail(a, 0.069 + 0.055 * t, 3.5 * Math.max(0, sin(PI * t)) ** 0.42 - 0.85)
const bun: Surface = (a, t, lift = 0) => {
  const theta = PI * (0.005 + 0.99 * t)
  const phi = a + theta * 1.26
  const r = lift + 1.5 * sin(7 * a + theta) + 0.46 * cos(16 * a)
  return [
    (31 + r) * sin(theta) * cos(phi),
    969 + (27 + r) * sin(theta) * sin(phi),
    -61 + (24 + r) * cos(theta),
  ]
}

export function tiedHair(style: HairStyle) {
  if (style !== '低马尾' && style !== '盘发') return
  const pony = style === '低马尾'
  return { head: cap(pony), knot: pony ? ponytail : bun, pony }
}

// 原长发的透明贴图按披肩发片展开。束发使用连续展开的深栗色发丝纹理，以免沿用透明缺口。
export function strandMap() {
  const width = 1024,
    height = 32,
    data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width; i++) {
    const a = (i * 2 * PI) / width
    const strand = 5 * sin(66 * a) + 4 * cos(137 * a) + 6 * cos(369 * a)
    for (let j = 0; j < height; j++) {
      const tone =
        j >= height - 3 ? 18 : 53 + strand + 4 * cos(18 * a + j * 0.14) + 2 * sin(4 * a - j * 0.13)
      data.set([tone, tone * 0.745, tone * 0.616, 255], (j * width + i) * 4)
    }
  }
  return { width, height, data }
}

function direction(p: Point, q: Point): Point {
  const x = q[0] - p[0],
    y = q[1] - p[1],
    z = q[2] - p[2]
  const len = Math.hypot(x, y, z) || 1
  return [x / len, y / len, z / len]
}

// 在原发片折向后背之前截断，按每条边插入交点，保留上段发片的纹理与流向。
export function bobEnd(x: number, z: number) {
  return 852 + 2 * sin(0.41 * x + 0.1 * z) + 1.4 * cos(0.34 * z) - 0.043 * z
}
function cutBob(hair: Mesh): Mesh {
  const points: number[] = [],
    indices: number[] = []
  const v = hair.vertices
  const end = (j: number) => v[j + 1] * 1000 + 500 - bobEnd(v[j] * 1000, v[j + 2] * 1000)
  const ids = new Map<number, number>()
  function point(a: number, b: number = a) {
    const key = Math.min(a, b) * v.length + Math.max(a, b)
    const found = ids.get(key)
    if (found !== undefined) return found
    const id = points.length / vertexFloats
    ids.set(key, id)
    const t = a === b ? 0 : end(a) / (end(a) - end(b))
    for (let i = 0; i < vertexFloats; i++) points.push(v[a + i] + t * (v[b + i] - v[a + i]))
    points[points.length - 1] = a === b ? ramp(1 - end(a) / 12) : 1
    return id
  }
  const faces = hair.indices
  for (let j = 0; j < faces.length; j += 3) {
    const slice: number[] = []
    for (let k = 0; k < 3; k++) {
      const a = faces[j + k] * vertexFloats,
        b = faces[j + ((k + 1) % 3)] * vertexFloats
      const keepA = end(a) > 0,
        keepB = end(b) > 0
      if (keepA) slice.push(point(a))
      if (keepA !== keepB) slice.push(point(a, b))
    }
    for (let k = 2; k < slice.length; k++) indices.push(slice[0], slice[k - 1], slice[k])
  }
  return { ...hair, vertices: Float32Array.from(points), indices: Uint16Array.from(indices) }
}

function styleMesh(hair: Mesh, style: HairStyle): Mesh {
  if (style === '齐肩短发') hair = cutBob(hair)
  const tied = tiedHair(style)
  if (!tied) {
    const vertices = hair.vertices.slice()
    for (let i = 0; i < vertices.length; i += vertexFloats) {
      const x = vertices[i] * 1000,
        y = vertices[i + 1] * 1000 + 500,
        z = vertices[i + 2] * 1000
      const p = shapeHair(style, x, y, z)
      const q = shapeHair(
        style,
        x + 0.1 * vertices[i + 6],
        y + 0.1 * vertices[i + 7],
        z + 0.1 * vertices[i + 8],
      )
      vertices.set([p[0] * 0.001, p[1] * 0.001 - 0.5, p[2] * 0.001, 0, 0, 0, ...direction(p, q)], i)
    }
    calculateNormals(vertices, hair.indices)
    return { ...hair, vertices, hairStyle: style }
  }
  const scalp = tied.head
  const points: number[] = [],
    faces: number[] = [],
    seams: number[] = []
  function surface(at: Surface, cols: number, rows: number, tail: boolean, side = false) {
    for (let j = 0; j <= rows; j++) {
      const t = 0.002 + (0.998 * j) / rows
      const start = points.length / vertexFloats
      for (let k = 0; k <= cols; k++) {
        // 后缝两端相邻存储，摆姿后仍能共享位置和法线。
        const id = k === 0 ? 0 : k === 1 ? cols : k - 1
        const u = id / cols,
          angle = PI * (2 * u - 1)
        const [x, y, z] = at(angle, t)
        const flow = direction(at(angle, t - 0.001), at(angle, t + 0.001))
        const tip = side
          ? ramp((t - 0.26) / 0.66)
          : tail
            ? ramp((t - 0.4 + 0.12 * sin(6 * angle)) / 0.54)
            : at === scalp
              ? 0.99 * ramp((t - 0.92) / 0.08)
              : 0
        points.push(
          x * 0.001,
          y * 0.001 - 0.5,
          z * 0.001,
          0,
          0,
          0,
          ...flow,
          u,
          at === band ? 0.985 : 0.85 * t,
          1,
          tip,
        )
      }
      seams.push(start + 1)
      if (!j) continue
      for (let k = 0; k < cols; k++) {
        const a = start + (k === 0 ? 0 : k + 1),
          b = start + (k === cols - 1 ? 1 : k + 2)
        const c = a - cols - 1,
          d = b - cols - 1
        faces.push(c, a, b, c, b, d)
      }
    }
  }
  surface(tied.head, 112, 44, false)
  surface(tied.knot, 72, 36, tied.pony)
  if (tied.pony) surface(band, 48, 8, false)
  for (const side of [-1, 1]) surface(temple(side), 16, 19, false, true)
  const vertices = Float32Array.from(points),
    indices = Uint16Array.from(faces),
    backSeams = Uint16Array.from(seams)
  calculateNormals(vertices, indices)
  joinBackSeams(vertices, backSeams)
  return { ...hair, vertices, indices, backSeams, texture: strandMap(), hairStyle: style }
}

// 每次切换从原始发网开始。缓存只跟随这份底模的生命周期，避免反复切换时叠加形变。
const sources = new WeakMap<Mesh, Mesh>()
const variants = new WeakMap<Mesh, Map<HairStyle, Mesh>>()
export function applyHairStyle(human: Human, style: HairStyle, model: Model): Human {
  if (model !== '女模' && model !== '男模') return human
  const current = human.parts.find((part) => part.material === 'hair')
  if (!current || (current.hairStyle ?? '原发型') === style) return human
  const original = sources.get(current) ?? current
  let hair = original
  if (style !== '原发型') {
    if ((model === '男模') !== (style === '短寸' || style === '蓬松短发')) return human
    const cache = variants.get(original) ?? new Map<HairStyle, Mesh>()
    hair = cache.get(style) ?? styleMesh(original, style)
    sources.set(hair, original)
    cache.set(style, hair)
    variants.set(original, cache)
  }
  return { ...human, parts: human.parts.map((part) => (part === current ? hair : part)) }
}
