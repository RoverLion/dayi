// 将 MakeHuman CC0 数据编译成移动端所需的姿态、索引和材质。传入素材目录，输出到 assets/figure。
const fs = require('node:fs'),
  path = require('node:path'),
  { encode } = require('fast-png')
const dir = path.resolve(process.argv[2])
const out = path.resolve(__dirname, '../assets/figure')
fs.mkdirSync(out, { recursive: true })
const source = (n) => fs.readFileSync(path.join(dir, n))
const weights = JSON.parse(source('weights.json')).weights,
  rig = JSON.parse(source('rig.json'))
const read = (n) => source(n).toString('utf8').trim().split(/\r?\n/)
function obj(file) {
  const p = [],
    uv = [],
    faces = [],
    groups = {}
  let group = ''
  for (const line of read(file + '.obj')) {
    const [k, ...v] = line.trim().split(/\s+/)
    if (k === 'g') group = v[0]
    if (k === 'v') p.push(v.map(Number))
    if (k === 'vt') uv.push([+v[0], 1 - v[1]])
    if (k === 'f') {
      const idx = v.map((t) => t.split('/').map((n) => +n - 1))
      ;(groups[group] ??= []).push(idx)
      if (file !== 'base' || group === 'body') faces.push(idx)
    }
  }
  return { p, uv, faces, groups }
}
const plus = (p, q, k = 1) => p.map((x, i) => x + q[i] * k)
const base = obj('base')
function build(sex) {
  const verts = base.p.map((p) => [...p])
  for (const line of read(sex + '.target')) {
    if (!/^\d/.test(line)) continue
    const [i, ...d] = line.split(/\s+/).map(Number)
    verts[i] = plus(verts[i], d)
  }
  const ids = [...new Set(base.faces.flat().map((v) => v[0]))]
  const y0 = Math.min(...ids.map((i) => verts[i][1])),
    y1 = Math.max(...ids.map((i) => verts[i][1]))
  const h = y1 - y0
  const norm = ([x, y, z]) => [x / h, (y - y0) / h, z / h]
  const joint = (n, k = 'head') => {
    const idx = rig.joints[n + '____' + k]
    return norm(idx.reduce((a, i) => plus(a, verts[i], 1 / idx.length), [0, 0, 0]))
  }
  const point = verts.map(norm)
  const w = verts.map(() => [0, 0, 0])
  for (const [name, pairs] of Object.entries(weights)) {
    const g = /arm|metacarpal|wrist|finger/.test(name)
      ? 0
      : /leg|foot|toe/.test(name)
        ? 1
        : /head|eye|neck/.test(name)
          ? 2
          : -1
    if (g >= 0) for (const [i, wt] of pairs) w[i][g] += wt
  }
  return { ids, verts, norm, point, joint, w, h }
}

const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n))
const sub = (a, b) => plus(a, b, -1)
const mul = (a, s) => a.map((x) => x * s)
const dot = (a, b) => a.reduce((v, x, i) => v + x * b[i], 0)
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x]
const unit = (a) => mul(a, 1 / Math.hypot(...a))

// 按骨骼起止点求最小旋转，沿轴向缩放，在肘部和手腕处混合相邻骨骼。
function bind(a, b, start, end) {
  const u = unit(sub(b, a)),
    v = unit(sub(end, start))
  const n = cross(u, v),
    cos = dot(u, v)
  const ratio = Math.hypot(...sub(end, start)) / Math.hypot(...sub(b, a))
  return (p) => {
    const d = sub(p, a)
    const rotated = plus(plus(d, cross(n, d)), cross(n, cross(n, d)), 1 / (1 + cos))
    return plus(plus(start, rotated), v, dot(d, u) * (ratio - 1))
  }
}
function pose(model, sex) {
  const { joint, point, w } = model
  const male = sex === 'male'
  const bones = point.map(() => [0, 0, 0])
  for (const [name, pairs] of Object.entries(weights)) {
    const offset = name.startsWith('upperarm')
      ? 0
      : name.startsWith('lowerarm')
        ? 1
        : /finger|metacarpal|wrist/.test(name)
          ? 2
          : -1
    if (offset >= 0) for (const [i, weight] of pairs) bones[i][offset] += weight
  }
  const joints = [
    joint('upperarm01.L'),
    joint('lowerarm01.L'),
    joint('wrist.L'),
    joint('finger3-3.L', 'tail'),
  ]
  const rest = [
    [0.106, 0.79, 0],
    [0.141, 0.63, -0.011],
    [0.165, 0.479, 0.013],
    [0.17, 0.386, 0.03],
  ]
  const transforms = rest.slice(1).map((end, i) => bind(joints[i], joints[i + 1], rest[i], end))
  return (input, index) => {
    const sign = Math.sign(input[0]) || 1
    let [x, y, z] = input
    x = Math.abs(x)
    let arm = index === undefined ? 0 : clamp(w[index][0])
    const head = clamp((y - 0.82) / 0.05)
    const leg = clamp((0.495 - y) / 0.105)
    const lf = clamp((y - 0.04) / 0.424)
    const center = male ? 0.111 - 0.05 * lf : 0.102 - 0.041 * lf
    const depth = male ? 0.005 + 0.01 * lf : 0.018 + 0.016 * lf
    const torso = (male ? 0.012 : 0.025) + 0.009 * Math.sin((y - 0.575) * 29)
    const transformed = [
      (1 - leg) * x + leg * (0.065 - 0.014 * lf + (x - center) * 0.93),
      y,
      z - (1 - leg) * (torso * (1 - head) + 0.025 * head) - leg * depth,
    ]
    if (y > 0.85) transformed[2] = z - 0.025
    if (arm > 0.001) {
      const p = bones[index].reduce(
        (vec, weight, j) => plus(vec, transforms[j]([x, y, z]), weight),
        [0, 0, 0],
      )
      for (let k = 0; k < 3; k++) transformed[k] = (1 - arm) * transformed[k] + p[k]
    }
    transformed[0] *= sign
    return [...transformed, arm]
  }
}

// MakeHuman 的附件使用三点重心坐标与各轴偏移，避免换头型后头发、眼球和眉毛脱离面部。
function accessory(name, model) {
  const rows = read(name + '.mhclo')
  const scale = ['x', 'y', 'z'].map((axis, k) => {
    const row = rows.find((s) => s.startsWith(axis + '_scale '))
    if (!row) return 1
    const [, a, b, size] = row.split(/\s+/)
    return Math.abs(model.verts[a][k] - model.verts[b][k]) / Number(size)
  })
  const result = obj(name)
  const map = rows
    .slice(rows.findIndex((s) => s.startsWith('verts ')) + 1)
    .filter((s) => /^\s*\d/.test(s))
    .slice(0, result.p.length)
  if (map.length !== result.p.length) throw Error('缺少附件顶点 ' + name)
  result.p = map.map((s) => {
    const row = s.trim().split(/\s+/).map(Number)
    if (row.length === 1) return model.point[row[0]]
    return model.norm(
      scale.map((val, k) =>
        row.slice(0, 3).reduce((sum, i, j) => sum + model.verts[i][k] * row[j + 3], val * row[k + 6]),
      ),
    )
  })
  return result
}

function material(name) {
  const pic = require('pngjs').PNG.sync.read(source(name + '.png'))
  pic.channels = 4
  return (x, y) => {
    const off =
      (Math.floor(clamp(y) * (pic.height - 1)) * pic.width + Math.floor(clamp(x) * (pic.width - 1))) *
      pic.channels
    return [
      pic.data[off],
      pic.data[off + 1],
      pic.data[off + 2],
      pic.channels === 4 ? pic.data[off + 3] : 255,
    ]
  }
}
function bake(name, sampler, width, height) {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const rgb = sampler((x + 0.5) / width, (y + 0.5) / height)
      data.set(rgb, (y * width + x) * 4)
    }
  fs.writeFileSync(path.join(out, name + '.png'), encode({ data, width, height, channels: 4 }))
}
const pack = (vertices, triangles) => {
  const buffer = Buffer.alloc(vertices.length * 14)
  vertices.forEach(([x, y, z, u, v, arm, r, g, b], i) => {
    const k = i * 14
    for (const [j, t] of [x, y, z].entries()) buffer.writeInt16LE(Math.round(t * 29000), k + 2 * j)
    buffer.writeUInt16LE(Math.round(clamp(u) * 65535), k + 6)
    buffer.writeUInt16LE(Math.round(clamp(v) * 65535), k + 8)
    buffer.set([Math.round(255 * arm), r, g, b], k + 10)
  })
  const indices = Buffer.alloc(triangles.length * 2)
  triangles.forEach((v, i) => indices.writeUInt16LE(v, i * 2))
  return [buffer.toString('base64'), indices.toString('base64')]
}
function assemble(sex, hair) {
  const model = build(sex),
    adapt = pose(model, sex)
  const skin = material('young_lightskinned_' + sex + '_diffuse3')
  const parts = []
  // 仅保留头部贴图区及外露四肢的颜色。衣身覆盖区移除内部三角面，防止透出皮肤。
  const box = [0.69, 0.235, 0.308, 0.565]
  bake(sex + 'Face', (u, v) => skin(box[0] + box[2] * u, box[1] + box[3] * v), 526, 962)
  for (const name of ['base', 'high-poly', 'eyebrow011', 'eyelashes01', hair]) {
    const body = name === 'base'
    const shape = body ? base : accessory(name, model)
    const vertices = [],
      triangles = [],
      map = new Map()
    const centers = body ? model.point.map((p, i) => adapt(p, i)) : shape.p.map((p) => adapt(p))
    for (const face of shape.faces) {
      if (
        body &&
        face.every(([i]) => {
          const [, y, , arm] = centers[i]
          return arm < 0.08 && y < 0.788 && y > 0.395
        })
      )
        continue
      const corners = face.map(([i, j]) => {
        const key = body ? i : i + '_' + j
        if (!map.has(key)) {
          const [x, y, z, arm] = centers[i]
          let [u, v] = shape.uv[j],
            rgb = [255, 255, 255]
          if (body) {
            rgb = skin(u, v).slice(0, 3)
            u = (u - box[0]) / box[2]
            v = (v - box[1]) / box[3]
            if (y < 0.86 || u <= 0 || u >= 1 || v <= 0 || v >= 1) u = v = 0
          }
          map.set(key, vertices.length)
          vertices.push([x, y, z, u, v, arm, ...rgb])
        }
        return map.get(key)
      })
      for (let i = 2; i < corners.length; i++) triangles.push(corners[0], corners[i - 1], corners[i])
    }
    parts.push(pack(vertices, triangles))
    console.log(sex, name, vertices.length, triangles.length / 3)
  }
  fs.writeFileSync(path.join(out, sex + '.json'), JSON.stringify(parts))
}
for (const [name, asset, size] of [
  ['iris', 'brown_eye', 384],
  ['brow', 'eyebrow011', 256],
  ['lash', 'eyelashes01', 256],
  ['femaleHair', 'long01_diffuse', 1024],
  ['maleHair', 'short02_diffuse', 1024],
]) {
  const m = material(asset)
  bake(name, (u, v) => m(u, v), size, size)
}
assemble('female', 'long01')
assemble('male', 'short02')
