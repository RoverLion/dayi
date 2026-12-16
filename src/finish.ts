import { squareDress, gatherDress } from './sundress.ts'
import type { Mesh } from './tailor'

const bell = (x: number, w: number) => Math.exp(-((x / w) ** 2))
const ramp = (x: number, a: number, b: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 西裤侧缝承接重量，前中线沿裤长压烫。后膝弯折和鞋面挤压各自形成方向不同的局部褶皱。
function trousers(mesh: Mesh, s: number) {
  const v = mesh.vertices,
    uv = mesh.clothUV!
  const radius = (2 * Math.abs(uv[0])) / Math.PI
  const cuff = uv[1]
  for (let i = 0, j = 0; i < v.length; i += s, j += 3) {
    const y = uv[j + 1],
      x = v[i],
      z = v[i + 2],
      sign = i < v.length / 2 ? -1 : 1
    const theta = (uv[j] * sign) / radius
    const side = Math.sin(theta),
      front = Math.cos(theta)
    const leg = ramp(y, 0.445, 0.34) * ramp(Math.abs(x), 0.0005, 0.009)
    const sideWeight = bell(side - 0.041 * sign, 0.161)
    const pressed = sideWeight * (1 - 0.38 * bell(y - 0.084, 0.052) - 0.32 * bell(y - 0.272, 0.034))
    // 直腿背膝褶浅，迈出的膝盖在背面和外侧承受更多挤压。
    const knee = y - (sign === 1 ? 0.273 : 0.282) + side * (sign === 1 ? 0.028 : -0.015)
    const pinch =
      (sign === 1 ? 1 : 0.5) *
      (0.5 - 0.5 * front) *
      (bell(knee, 0.013) - 0.58 * bell(knee + 0.014, 0.009) + 0.38 * bell(knee + 0.033, 0.012))
    const ankle =
      y -
      cuff -
      (sign < 0 ? 0.038 : 0.03) -
      0.015 * side +
      0.007 * front -
      0.006 * sign * side * side
    const pressure =
      (0.7 + 0.3 * front) *
      (bell(ankle, 0.013) -
        0.64 * bell(ankle + 0.014, 0.009) +
        0.52 * bell(ankle - 0.027 + 0.026 * side * sign, 0.015) * (0.7 + 0.3 * sign))
    const seam = bell(front, 0.073)
    const binding = bell(y - cuff - 0.008, 0.0012)
    const stitch = bell(y - cuff - 0.0068, 0.00077)
    const drape =
      0.00078 * Math.sin(theta * 5.0 + 0.65 * Math.cos(y * 19 + sign)) +
      0.00052 * Math.sin(theta * 8.0 - 0.47 * y)
    const lift =
      (0.0053 * pressed +
        0.0026 * pinch +
        0.0042 * pressure +
        drape -
        0.0007 * seam -
        0.00045 * binding) *
      leg
    v[i] += sign * side * lift
    v[i + 2] += front * lift
    v[i + 11] *= 0.21
    v[i + 12] *=
      1 +
      leg * (0.065 * pressure + 0.046 * pinch - 0.105 * seam - 0.049 * pressed) -
      0.142 * binding +
      0.063 * stitch
    if (y > 0.422 && z > 0) {
      const pocket = bell(Math.abs(x) - 0.095 + (y - 0.48) * 0.27, 0.0035) * bell(y - 0.512, 0.044)
      const upper = bell(y - 0.519, 0.065)
      const pleat = bell(Math.abs(x) - 0.057 - (y - 0.5) * 0.072, 0.006) * upper
      const fly = bell(x - 0.003, 0.0035) * upper
      const line = bell(x - 0.016, 0.0024) * upper
      // 门襟在裆弯收口，左右袋口下方各留一条随站姿方向变化的牵引褶。
      const drag = y - 0.462 + 0.036 * Math.sin(14 * x * sign) - 0.006 * sign
      const fold =
        (bell(drag, 0.011) - 0.65 * bell(drag + 0.013, 0.009)) *
        bell(Math.abs(x) - 0.068, 0.022) *
        ramp(Math.abs(x), 0, 0.017)
      const diagonal =
        bell(y - 0.454 + 0.29 * Math.abs(x) + 0.003 * sign, 0.008) *
        bell(Math.abs(x) - 0.045, 0.028) *
        ramp(Math.abs(x), 0, 0.014)
      v[i + 2] +=
        0.0022 * pocket +
        0.0031 * pleat +
        0.0021 * fly -
        0.0012 * line +
        0.0016 * diagonal +
        0.0019 * fold
      v[i + 12] *=
        1 -
        0.23 * pocket +
        0.051 * pleat -
        0.175 * fly -
        0.136 * line +
        0.046 * diagonal +
        0.058 * fold
    }
  }
}

function loafers(mesh: Mesh, s: number) {
  const v = mesh.vertices
  for (let i = 0; i < v.length; i += s) {
    const y = v[i + 1] + 0.5,
      z = v[i + 2]
    const metal = v[i + 6] > 0.62
    if (metal) continue
    const toe = ramp(z, 0.038, 0.095)
    const leather = ramp(y, 0.012, 0.019)
    const lip = bell(y - 0.023, 0.002) * toe
    v[i] += (v[i] - Math.sign(v[i]) * 0.065) * (0.149 * toe - 0.029 * leather)
    v[i + 1] -= 0.0028 * toe * leather
    v[i + 2] += 0.003 * lip
    v[i + 11] *= 0.16
    v[i + 12] *= (0.71 + 0.065 * leather) * (1 + 0.16 * lip - 0.17 * bell(y - 0.011, 0.002))
  }
}

// 风衣用左右前幅的真实截面定位驳领、腰带和成对扣子，插入衣袖之前以沿用躯干的变形权重。
function trench(mesh: Mesh, s: number) {
  const v = mesh.vertices,
    uv = mesh.clothUV!
  const split = mesh.sleeveOffset ?? v.length,
    end = split / s
  const verts: number[] = [],
    coords: number[] = [],
    faces: number[] = []
  const rows: number[] = []
  for (let i = 0; i < end; i++) {
    if (!i || uv[3 * i + 1] !== uv[3 * i - 2]) rows.push(i)
    const j = i * s,
      y = uv[3 * i + 1]
    v[j + 11] *= 0.035
    const folds = Math.sin(uv[3 * i] * 129 + Math.sin(11 * y)) * 0.0023 * ramp(y, 0.577, 0.341)
    v[j] += v[j + 3] * folds
    v[j + 2] += v[j + 5] * folds
    const belt = Math.abs(y - 0.62)
    const lift = 0.0032 * ramp(belt, 0.016, 0.012)
    v[j] += v[j + 3] * lift
    v[j + 2] += v[j + 5] * lift
    v[j + 12] *= 1 - 0.25 * bell(belt - 0.018, 0.0038) - 0.092 * bell(y - 0.326, 0.004)
  }
  const count = rows[1]
  const add = (
    x: number,
    y: number,
    z: number,
    u: number,
    t: number,
    shade: number,
    button = false,
  ) => {
    const color = button ? [0.223, 0.146, 0.102] : [v[6], v[7], v[8]]
    verts.push(x, y, z, 0, 0, 0, ...color, 0, 0, 0, shade)
    coords.push(u, t, button ? 4 : 0)
  }
  const rowIndex = (i: number, sign: number, offset: number) =>
    rows[i] + (sign > 0 ? offset : count - 1 - offset)
  const patch = (
    w: number,
    h: number,
    reverse: boolean,
    point: (col: number, row: number) => void,
  ) => {
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        const i = end + verts.length / s
        point(c, r)
        if (!r || !c) continue
        if (reverse) faces.push(i - w - 1, i - 1, i - w, i - 1, i, i - w)
        else faces.push(i - w - 1, i - w, i - 1, i - 1, i - w, i)
      }
  }
  for (const sign of [-1, 1]) {
    // 腰带覆盖内侧边口，边缘翻折回衣身并在正面留两道压线。
    const beltAt = rows.findIndex((id) => uv[id * 3 + 1] >= 0.62)
    patch(23, 9, sign < 0, (c, r) => {
      const j = s * rowIndex(beltAt, sign, c),
        t = r / 8
      const margin = r === 0 || r === 8
      const offset = margin ? -0.003 : 0.0034
      const dy = (t - 0.5) * 0.028
      add(
        v[j] + v[j + 3] * offset - (c === 0 ? 0.003 * sign : 0),
        v[j + 1] + dy,
        v[j + 2] + v[j + 5] * offset,
        uv[(j / s) * 3],
        0.62 + dy,
        margin ? 0.63 : r === 1 || r === 7 ? 0.87 : 1.02,
      )
    })
    const first = rows.findIndex((id) => uv[id * 3 + 1] > 0.667)
    patch(17, rows.length - first - 1, sign < 0, (c, r) => {
      const id = first + r,
        origin = rows[id],
        y = uv[3 * origin + 1],
        t = c / 16
      const width =
        0.2 +
        6.7 * ramp(y, 0.667, 0.777) -
        3.5 * bell(y - 0.798, 0.005) -
        5.9 * ramp(y, 0.818, 0.844)
      const k = Math.max(0.04, t * width)
      const a = s * rowIndex(id, sign, Math.floor(k)),
        b = a + sign * s
      const at = (i: number) => v[a + i] + (v[b + i] - v[a + i]) * (k % 1)
      const lifted = 0.011 * (1 - 0.35 * t) * ramp(y, 0.665, 0.719)
      const edge = ramp(t, 0.92, 1) + ramp(t, 0.08, 0)
      add(
        at(0) - sign * 0.005 * (1 - t),
        at(1) + 0.005 * t,
        at(2) + lifted * (1 - 0.65 * edge) + 0.001,
        t * 0.052,
        y,
        1.028 - 0.17 * edge - 0.092 * bell(t - 0.875, 0.037),
      )
    })
    for (const level of [0.466, 0.539, 0.707]) {
      const id = rows.findIndex((offset) => uv[offset * 3 + 1] >= level)
      const center = rowIndex(id, sign, level > 0.66 ? 4 : 3) * s
      const heights = [-0.001, 0.003, 0.005, 0.0055, 0.0046, 0.0046]
      const radii = [0.006, 0.0074, 0.007, 0.0058, 0.0046, 0]
      patch(25, radii.length, false, (c, r) => {
        const a = (2 * Math.PI * c) / 24,
          x = radii[r] * Math.cos(a),
          y = radii[r] * Math.sin(a)
        add(
          v[center] + x,
          v[center + 1] + y,
          v[center + 2] + heights[r] - sign * 0.42 * x,
          x,
          y,
          0.85 + 0.18 * Math.cos(3 * a) + 0.31 * Number(r === 3),
          true,
        )
      })
    }
  }
  const n = verts.length / s
  if (n + v.length / s > 65535) throw Error('风衣细节超出索引范围')
  const vertices = new Float32Array(v.length + verts.length)
  vertices.set(v.subarray(0, split))
  vertices.set(verts, split)
  vertices.set(v.subarray(split), split + verts.length)
  const clothUV = new Float32Array(uv.length + coords.length)
  clothUV.set(uv.subarray(0, end * 3))
  clothUV.set(coords, end * 3)
  clothUV.set(uv.subarray(end * 3), (end + n) * 3)
  const indices = new Uint16Array(mesh.indices.length + faces.length)
  indices.set(mesh.indices.map((i) => (i < end ? i : i + n)))
  indices.set(faces, mesh.indices.length)
  return {
    ...mesh,
    vertices,
    indices,
    clothUV,
    // 驳领和腰带插在衣身与袖子之间，袖子上的后缝索引需要同步平移。
    backSeams: mesh.backSeams?.map((i) => (i < end ? i : i + n)),
    sleeveOffset: mesh.sleeveOffset == null ? undefined : split + verts.length,
  }
}

export function finishGarment(mesh: Mesh, stride: number) {
  const item = mesh.garment
  if (!item || item.photo) return mesh
  if (item.asset === 8 && item.slot === '鞋履' && (!item.pattern || item.pattern === '低帮鞋'))
    loafers(mesh, stride)
  if (mesh.clothUV) {
    if (
      item.asset === 4 &&
      item.slot === '下装' &&
      !mesh.skirt &&
      (!item.pattern || item.pattern === '长裤') &&
      Math.abs(mesh.clothUV[0]) > 0
    )
      trousers(mesh, stride)
    if (squareDress(item)) gatherDress(mesh, stride)
    if (item.asset === 12 && item.slot === '外套') return trench(mesh, stride)
  }
  return mesh
}
