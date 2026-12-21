// Mint Store Display Mannequin，CC0 1.0。原始 GLB 自行下载，转换全过程离线。
// https://mint.gg/free-3d-models/store-display-mannequin
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const sourceHash = 'e6378e53bdef3fe54d19cc72eeb51997597ff726a9cdada1f704554d93d7497d'
const outputs = {
  'storeFemale.json': 'd75921d9daee93e07042780386eb0735338e7aad3e6d8c1a6a0a2752b3f5fcd5',
  'storeMale.json': 'f4310bab9de378d6f974a499b12cb2e085dbf174a2c2dcce7b3b6ef2d91067ad',
}
const help = [
  '用法  node scripts/compile-store.cjs <原始.glb> [输出目录]',
  '      node scripts/compile-store.cjs <原始.glb> --out <输出目录>',
  '      node scripts/compile-store.cjs --help',
  '将 Mint Store Display Mannequin 转为 storeFemale.json 和 storeMale.json。',
  '默认输出到项目的 assets/figure。指定目录相对于当前工作目录解析。',
  '原始文件 SHA256  ' + sourceHash,
].join('\n')
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const scale = 29000
const stride = 14

function ramp(v, a, b) {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// 源文件按纹理接缝拆点。只读经校验版本的几何数据，合并同位置的点，恢复曲面连通性。
function readMesh(file) {
  const bytes = fs.readFileSync(file)
  const digest = sha256(bytes)
  if (digest !== sourceHash) throw Error('GLB SHA256 不符，实际 ' + digest + '，预期 ' + sourceHash)
  const length = bytes.readUInt32LE(12)
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + length))
  const primitive = gltf.meshes[0].primitives[0]
  function read(index, width, type, method) {
    const accessor = gltf.accessors[index]
    const view = gltf.bufferViews[accessor.bufferView]
    const offset = 28 + length + view.byteOffset + accessor.byteOffset
    if (accessor.componentType !== type || view.byteStride) throw Error('未识别的 GLB 数据格式')
    return Array.from({ length: width * accessor.count }, (_, i) => bytes[method](offset + i * 4))
  }
  const coords = read(primitive.attributes.POSITION, 3, 5126, 'readFloatLE')
  const indices = read(primitive.indices, 1, 5125, 'readUInt32LE')
  const points = [],
    unique = new Map(),
    remap = []
  for (let i = 0; i < coords.length; i += 3) {
    const p = coords.slice(i, i + 3)
    const key = p.join(',')
    if (!unique.has(key)) unique.set(key, points.push(p) - 1)
    remap.push(unique.get(key))
  }
  return { points, indices: indices.map((i) => remap[i]) }
}

// 以脚底平面切掉底座。每条跨面边只生成一个交点，保留从头顶可达的连通分量。
function removeStand({ points, indices }) {
  const floor = -0.92945
  const intersections = new Map()
  const triangles = []
  function cut(a, b) {
    const key = Math.min(a, b) * 65536 + Math.max(a, b)
    if (!intersections.has(key)) {
      const p = points[a],
        q = points[b]
      const t = (floor - p[1]) / (q[1] - p[1])
      const point = p.map((x, k) => (k === 1 ? floor : x + t * (q[k] - x)))
      intersections.set(key, points.push(point) - 1)
    }
    return intersections.get(key)
  }
  for (let i = 0; i < indices.length; i += 3) {
    const poly = []
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)]
      const above = points[a][1] > floor
      if (above) poly.push(a)
      if (above !== points[b][1] > floor) poly.push(cut(a, b))
    }
    for (let j = 2; j < poly.length; j++) triangles.push([poly[0], poly[j - 1], poly[j]])
  }
  const top = points.reduce((best, p, i) => (p[1] > points[best][1] ? i : best), 0)
  const outgoing = points.map(() => new Set())
  for (const face of triangles) {
    for (let i = 0; i < 3; i++) outgoing[face[i]].add(face[(i + 1) % 3])
  }
  // Set 按加入顺序遍历，固定最终顶点编号，手臂权重和男模也使用这份顺序。
  const connected = new Set([top])
  for (const i of connected) for (const j of outgoing[i]) connected.add(j)
  const map = new Map([...connected].map((i, j) => [i, j]))
  const height = points[top][1] - floor
  const vertices = [...connected].map((i) => {
    const [x, y, z] = points[i]
    return [x / height + 0.00014, (y - floor) / height, z / height + 0.004]
  })
  const faces = triangles
    .filter(([i]) => connected.has(i))
    .map((face) => face.map((i) => map.get(i)))
  return { vertices, faces }
}

// 在量化后的整数格点上做耳切，防止脚底的短边舍入后共线。两只脚分别封底，法线朝下。
function sealFeet(packed, faces) {
  const atFloor = (i) => packed[i][1] === -scale / 2
  const triangles = faces.filter((face) => !face.every(atFloor))
  const rim = new Map()
  for (const face of triangles) {
    for (let j = 0; j < 3; j++) {
      const a = face[j],
        b = face[(j + 1) % 3]
      if (!atFloor(a) || !atFloor(b)) continue
      if (rim.has(b)) throw Error('脚底切口存在重边')
      rim.set(b, a)
    }
  }
  function area(i, j, k) {
    const a = packed[i],
      b = packed[j],
      c = packed[k]
    return (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])
  }
  let count = 0
  while (rim.size) {
    const loop = []
    let i = rim.keys().next().value
    do {
      loop.push(i)
      const next = rim.get(i)
      if (next === undefined) throw Error('脚底切口未闭合')
      rim.delete(i)
      i = next
    } while (i !== loop[0])
    count++
    while (loop.length > 3) {
      let best = -1,
        bestSize = 0
      const n = loop.length
      for (let k = 0; k < n; k++) {
        const a = loop[(k + n - 1) % n],
          b = loop[k],
          c = loop[(k + 1) % n]
        const size = area(a, b, c)
        if (size <= bestSize) continue
        const inside = (j) =>
          j !== a &&
          j !== b &&
          j !== c &&
          area(a, b, j) >= 0 &&
          area(b, c, j) >= 0 &&
          area(c, a, j) >= 0
        if (loop.some(inside)) continue
        best = k
        bestSize = size
      }
      if (best < 0) throw Error('脚底无法封闭')
      triangles.push([loop[(best + n - 1) % n], loop[best], loop[(best + 1) % n]])
      loop.splice(best, 1)
    }
    if (loop.length !== 3 || area(...loop) <= 0) throw Error('脚底封口方向错误')
    triangles.push(loop)
  }
  if (count !== 2) throw Error('脚底切口数量不对')
  return triangles
}

function adjacency(points, triangles) {
  const near = points.map(() => new Set())
  for (const face of triangles) {
    for (let k = 0; k < 3; k++) {
      const a = face[k],
        b = face[(k + 1) % 3]
      near[a].add(b)
      near[b].add(a)
    }
  }
  return near
}

// 在腋下按曲面连通性区分双臂与躯干，避免把贴近臀部的指尖误判为身体。
function armWeights(points, near) {
  const cutoff = 0.705
  const weights = new Float64Array(points.length)
  const seen = new Set(),
    arms = []
  for (let i = 0; i < points.length; i++) {
    if (points[i][1] > cutoff || seen.has(i)) continue
    const group = new Set([i])
    for (const j of group) {
      seen.add(j)
      for (const k of near[j]) if (points[k][1] <= cutoff) group.add(k)
    }
    if ([...group].some((j) => points[j][1] < 0.3)) continue
    for (const j of group) weights[j] = 1
    arms.push(group.size)
  }
  if (arms.length !== 2 || arms.some((n) => n < 500)) throw Error('双臂连通检查失败')

  // 腋窝至肩峰的权重沿邻接边按距离倒数扩散，保留肩宽与衣袖锚点之间的柔和过渡。
  const band = []
  points.forEach(([x, h, z], i) => {
    if (h <= cutoff || h >= 0.84 || Math.abs(x) < 0.052) return
    const target = ramp(Math.abs(x), 0.062, 0.116) * (1 - ramp(h, 0.784, 0.837))
    const adjacent = [...near[i]].map((j) => {
      const [u, v, w] = points[j]
      return [j, 1 / Math.max(0.002, Math.hypot(x - u, h - v, z - w))]
    })
    const total = adjacent.reduce((sum, [, w]) => sum + w, 0)
    band.push({ i, target, adjacent, total })
    weights[i] = target
  })
  for (let pass = 0; pass < 30; pass++) {
    const next = band.map(({ target, adjacent, total }) => {
      const blend = adjacent.reduce((sum, [j, w]) => sum + weights[j] * w, 0) / total
      return 0.08 * target + 0.92 * blend
    })
    band.forEach(({ i }, k) => {
      weights[i] = next[k]
    })
  }
  return weights
}

// 男款在已量化的女款基础上调整宽度和纵深，共用身高、腕部、脚底、权重和三角形索引。
const bell = (v, c, r) => Math.exp(-(((v - c) / r) ** 2))
function shapeMale([x, h, z, weight]) {
  const side = Math.sign(x),
    u = Math.abs(x)
  const hip = ramp(h, 0.3, 0.47) * ramp(h, 0.619, 0.505)
  const torso = ramp(h, 0.55, 0.657) * ramp(h, 0.839, 0.745)
  const shoulder = ramp(h, 0.541, 0.719) * ramp(h, 0.86, 0.827)
  const neck = ramp(h, 0.811, 0.852) * ramp(h, 0.927, 0.872)
  const waist = bell(h, 0.655, 0.044)
  const back = ramp(z, 0.047, -0.022)
  const arm = weight * ramp(h, 0.748, 0.7)
  const axis = 0.124 - 0.026 * ramp(h, 0.529, 0.723)
  const axisZ = 0.005 - 0.032 * ramp(h, 0.516, 0.67)
  const biceps = 0.082 * ramp(h, 0.535, 0.608) * ramp(h, 0.773, 0.694)
  const ax =
    axis * side * (1 + 0.126 * shoulder) + (x - side * axis) * (1 + biceps + 0.126 * shoulder)
  const az = z + (z - axisZ) * biceps
  const bodyX = x * (1 - 0.115 * hip + 0.126 * shoulder + 0.086 * waist + 0.12 * neck)
  let bodyZ = z * (1 - 0.105 * hip * back + 0.14 * torso * back + 0.087 * neck)
  bodyZ += 0.002 * hip - 0.011 * bell(h, 0.628, 0.074)
  const chest = ramp(h, 0.637, 0.711) * ramp(h, 0.808, 0.761)
  const front =
    0.054 +
    0.015 * bell(h, 0.727, 0.046) -
    0.018 * ramp(h, 0.755, 0.799) +
    0.005 * ramp(h, 0.7, 0.655)
  const rib =
    front -
    0.04 * (u / 0.075) ** 2.75 +
    (0.0017 * bell(u, 0.038, 0.022) - 0.002 * bell(u, 0, 0.016)) * bell(h, 0.739, 0.039)
  const strength = chest * ramp(z, 0.005, 0.038) * ramp(u, 0.085, 0.068)
  bodyZ += strength * (rib - bodyZ)
  return [bodyX + arm * (ax - bodyX), h, bodyZ + arm * (az - bodyZ)]
}

function normal(points, face) {
  const [a, b, c] = face.map((i) => points[i])
  const u = b.map((v, k) => v - a[k])
  const v = c.map((w, k) => w - a[k])
  return [0, 1, 2].map((j) => u[(j + 1) % 3] * v[(j + 2) % 3] - u[(j + 2) % 3] * v[(j + 1) % 3])
}

// 在曲面法线上平滑上臂与胸廓。限制腋窝的平滑幅度，固定每个点的高度。
function maleVertices(packed, weights, triangles, near) {
  const model = packed.map(([x, y, z], i) =>
    shapeMale([x / scale, y / scale + 0.5, z / scale, weights[i] / 255]),
  )
  for (let pass = 0; pass < 7; pass++) {
    const normals = model.map(() => [0, 0, 0])
    for (const face of triangles) {
      const h = model[face[0]][1]
      if (h < 0.51 || h > 0.9) continue
      const n = normal(model, face)
      for (const i of face) for (let j = 0; j < 3; j++) normals[i][j] += n[j]
    }
    const offsets = normals.map(([nx, ny, nz], i) => {
      const [x, h, z] = model[i]
      const outer =
        1 -
        ramp(Math.abs(x), 0.046, 0.074) *
          ramp(Math.abs(x), 0.116, 0.088) *
          ramp(z, 0.028, -0.015) *
          ramp(h, 0.67, 0.71) *
          ramp(h, 0.805, 0.766)
      const strength = ramp(h, 0.544, 0.609) * ramp(h, 0.872, 0.839) * outer
      const d2 = nx * nx + ny * ny + nz * nz
      if (!strength || !d2) return [0, 0]
      let dot = 0
      for (const j of near[i]) {
        const [u, y, w] = model[j]
        dot += (u - x) * nx + (y - h) * ny + (w - z) * nz
      }
      const delta = (dot * strength * 0.44) / (d2 * near[i].size)
      return [nx * delta, nz * delta]
    })
    offsets.forEach(([dx, dz], i) => {
      model[i][0] += dx
      model[i][2] += dz
    })
  }
  return model.map(([x, , z], i) => [Math.round(x * scale), packed[i][1], Math.round(z * scale)])
}

function encodeFaces(female, male, triangles) {
  const buffer = Buffer.alloc(triangles.length * 6)
  const edges = new Set()
  triangles.forEach((face, i) => {
    const a = normal(female, face),
      b = normal(male, face)
    const dot = a.reduce((sum, v, k) => sum + v * b[k], 0)
    if (dot <= 0.2 * Math.hypot(...a) * Math.hypot(...b)) throw Error('存在退化或翻转面')
    for (let j = 0; j < 3; j++) {
      const key = face[j] * 65536 + face[(j + 1) % 3]
      if (edges.has(key)) throw Error('存在重复边')
      edges.add(key)
      buffer.writeUInt16LE(face[j], i * 6 + j * 2)
    }
  })
  for (const key of edges) {
    if (!edges.has((key % 65536) * 65536 + Math.floor(key / 65536))) throw Error('存在开放边')
  }
  return buffer.toString('base64')
}

// 与加载端的 PackedPart 保持一致。位置占 6 字节，空 UV 占 4 字节，其后为手臂权重和白色 RGB。
function encode(points, weights, indices) {
  const buffer = Buffer.alloc(points.length * stride)
  const unique = new Set()
  points.forEach((p, i) => {
    const key = p.join(',')
    if (unique.has(key)) throw Error('量化后有重合顶点')
    unique.add(key)
    const off = i * stride
    for (let d = 0; d < 3; d++) buffer.writeInt16LE(p[d], off + 2 * d)
    buffer[off + 10] = weights[i]
    buffer.fill(255, off + 11, off + 14)
  })
  return JSON.stringify([[buffer.toString('base64'), indices]])
}

function compile(input, out) {
  const { vertices, faces } = removeStand(readMesh(input))
  const female = vertices.map(([x, h, z]) => [x, h - 0.5, z].map((v) => Math.round(v * scale)))
  const triangles = sealFeet(female, faces)
  const near = adjacency(vertices, triangles)
  const weights = Uint8Array.from(armWeights(vertices, near), (w) => Math.round(w * 255))
  const male = maleVertices(female, weights, triangles, near)
  const indices = encodeFaces(female, male, triangles)
  const result = {
    'storeFemale.json': encode(female, weights, indices),
    'storeMale.json': encode(male, weights, indices),
  }
  // 写入前同时校验两个文件，防止错误的输入或变形参数覆盖已有资产。
  for (const [name, data] of Object.entries(result)) {
    const digest = sha256(data)
    if (digest !== outputs[name]) throw Error(name + ' 未复现预期字节，实际 SHA256 ' + digest)
  }
  fs.mkdirSync(out, { recursive: true })
  for (const [name, data] of Object.entries(result)) {
    fs.writeFileSync(path.join(out, name), data)
    console.log(path.join(out, name), outputs[name])
  }
  console.log('顶点数', vertices.length, '三角面数', triangles.length)
}

function main(args) {
  if (args.includes('--help') || args.includes('-h')) return console.log(help)
  const [input, ...rest] = args
  if (!input || input.startsWith('-')) throw Error(help)
  if (rest[0] === '--out') {
    if (rest.length !== 2) throw Error(help)
    rest.shift()
  }
  const [output] = rest
  if (rest.length > 1 || output === '' || output?.startsWith('-')) throw Error(help)
  compile(input, output ? path.resolve(output) : path.join(__dirname, '../assets/figure'))
}

try {
  main(process.argv.slice(2))
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
