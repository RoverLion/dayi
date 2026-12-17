import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode } from 'fast-png'
import { goods } from '../src/engine.ts'
import { measureCloth } from '../src/fitting.ts'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { proportions, tailor, vertexFloats as stride } from '../src/tailor.ts'

function garment(figure, id, layered = false) {
  const image = decode(readFileSync('assets/c' + id + '.png'))
  return tailor(figure, goods[id], measureCloth(image), layered)
}

test('衬衫、针织、条纹与外套的左右袖片从各自的布料区域取样，避开透明背景', () => {
  const figure = proportions(figureProfile({}, '男模'), {})
  for (const id of [0, 1, 3, 12, 13]) {
    const { sleeveOffset, vertices, texture } = garment(figure, id)
    const count = [0, 0]
    for (let i = sleeveOffset; i < vertices.length; i += stride) {
      if (vertices[i + 11] < 0.5) continue
      const side = vertices[i] < 0 ? 0 : 1
      const u = vertices[i + 9]
      const x = Math.floor(u * texture.width)
      const y = Math.floor(vertices[i + 10] * texture.height)
      assert.equal(u < 0.5, side === 0)
      assert.ok(texture.data[(y * texture.width + x) * 4 + 3] > 149, goods[id].name)
      count[side]++
    }
    assert.ok(count.every((n) => n > 100))
  }
})

// 将射线垂直投影到截面上，在三角形内插值得到衣身沿该方向的深度，排除袖子。
function radius({ vertices: v, indices: idx, sleeveOffset = Infinity }, y, angle) {
  const sx = Math.sin(angle)
  const sz = Math.cos(angle)
  let r = -Infinity
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * stride
    const b = idx[i + 1] * stride
    const c = idx[i + 2] * stride
    if (a >= sleeveOffset) continue
    const ay = v[a + 1] + 0.5 - y
    const by = v[b + 1] + 0.5 - y
    const cy = v[c + 1] + 0.5 - y
    if (Math.min(ay, by, cy) > 0 || Math.max(ay, by, cy) < 0) continue
    const ax = v[a] * sz - v[a + 2] * sx
    const bx = v[b] * sz - v[b + 2] * sx
    const cx = v[c] * sz - v[c + 2] * sx
    const wa = bx * cy - cx * by
    const wb = cx * ay - ax * cy
    const wc = ax * by - bx * ay
    const w = wa + wb + wc
    if (!w || wa / w < 0 || wb / w < 0 || wc / w < 0) continue
    const x = (wa * v[a] + wb * v[b] + wc * v[c]) / w
    const z = (wa * v[a + 2] + wb * v[b + 2] + wc * v[c + 2]) / w
    r = Math.max(r, x * sx + z * sz)
  }
  return r
}

test('泡泡袖长裙的前领为水平直边，向两侧肩带上升，其他款式独立', () => {
  const figure = proportions(figureProfile({}, '女模'), {})
  const { vertices: v, clothUV: uv, sleeveOffset } = garment(figure, 15)
  const edge = [],
    shoulders = []
  for (let i = 0, j = 0; i < sleeveOffset; i += stride, j += 3) {
    if (uv[j + 1] < 0.841 || v[i + 2] < 0) continue
    if (Math.abs(v[i]) < 0.038) edge.push(v[i + 1] + 0.5)
    if (Math.abs(v[i]) > 0.047) shoulders.push(v[i + 1] + 0.5)
  }
  assert.ok(edge.length > 12 && shoulders.length > 12)
  assert.ok(Math.max(...edge) - Math.min(...edge) < 0.009)
  assert.ok(Math.max(...shoulders) > Math.max(...edge) + 0.022)
})

test('后缝两侧的几何与法线连续，保留独立的衣片坐标和风衣前襟开口', () => {
  for (const mode of ['女模', '男模']) {
    const f = proportions(figureProfile({}, mode), {})
    for (const id of [0, 1, 2, 3, 12, 15]) {
      const source = garment(f, id)
      for (const mesh of [source, stand(source, f)]) {
        const { vertices: v, clothUV: uv, backSeams, sleeveOffset } = mesh
        let sleeve = 0,
          body = 0
        for (const index of backSeams) {
          const b = index * stride,
            a = b - stride
          for (let i = 0; i < 6; i++)
            assert.equal(v[a + i], v[b + i], mode + goods[id].name + ' 后缝错位')
          assert.equal(v[a + 12], v[b + 12])
          if (b >= sleeveOffset) sleeve++
          else body++
          const j = 3 * index
          assert.ok(
            uv[j - 3] > 0 && uv[j] === -uv[j - 3],
            mode + goods[id].name + ' 后缝展开坐标错位',
          )
        }
        assert.ok(sleeve > 40 && body > 40)
        if (id === 12) {
          let last = 0
          while (uv[(last + 1) * 3 + 1] === uv[1]) last++
          assert.ok(Math.abs(v[0] - v[last * stride]) > 0.01)
        }
      }
    }
  }
})

test('站姿下风衣覆盖裙装从肩背到下摆的两侧及后片', () => {
  const figure = proportions(figureProfile({}, '女模'), {})
  const coat = stand(garment(figure, 12, true), figure, true)
  const dress = stand(garment(figure, 15, true), figure, true)
  for (const y of [0.33, 0.39, 0.48, 0.53, 0.6, 0.71, 0.76, 0.79, 0.81]) {
    for (let i = 4; i <= 12; i++) {
      const angle = (i * Math.PI) / 8
      const inner = radius(dress, y, angle)
      const outer = radius(coat, y, angle)
      assert.ok(inner > 0 && outer > inner + 0.001, `身高比例 ${y} 方向 ${i * 22.5}°`)
    }
  }
})

test('圆领、翻领内折边沿男女颈根连续围合，领口有厚度且肩侧不穿出', () => {
  for (const mode of ['男模', '女模']) {
    const male = mode === '男模'
    const figure = proportions(figureProfile({}, mode), {})
    const data = JSON.parse(
      readFileSync('assets/figure/' + (male ? 'male' : 'female') + '.json', 'utf8'),
    )
    const skin = humanMesh(data, [], figure, mode).parts[0]
    // 截面射线从颈根中心发出，以实际皮肤网格为基准。
    const center = male ? -0.012 : -0.019
    for (let i = 2; i < skin.vertices.length; i += stride) skin.vertices[i] -= center
    for (const id of [0, 1, 2, 3]) {
      const { vertices: v, clothUV: uv, sleeveOffset } = garment(figure, id)
      const neck = id === 1 ? 0.854 : 0.848
      const edge = []
      let samples = 0
      for (let i = 0, j = 0; i < sleeveOffset; i += stride, j += 3) {
        const h = uv[j + 1],
          x = v[i],
          y = v[i + 1] + 0.5,
          z = v[i + 2] - center
        if (id !== 1 && h >= 0.8399 && h <= 0.8491 && Math.abs(x) < 1e-6 && z > 0) edge.push(y)
        if (Math.abs(h - neck) > 0.0001 || ++samples % 5) continue
        const delta = Math.hypot(x, z) - radius(skin, y, Math.atan2(x, z))
        assert.ok(Math.abs(delta) < 0.0045, mode + ' ' + goods[id].name + ' 领边间距 ' + delta)
      }
      assert.ok(samples > 60)
      if (id !== 1) {
        assert.ok(Math.max(...edge) - edge[0] > 0.005)
        assert.ok(Math.max(...edge) - edge.at(-1) > 0.003)
      }
    }
  }
})

test('开衫、衬衫的扣线随各自扣孔转向', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  for (const id of [0, 1]) {
    const { vertices: v, clothUV: u, sleeveOffset } = garment(shape, id)
    const angles = new Set()
    for (let i = 0, j = 0; i < sleeveOffset; i += stride, j += 3) {
      if (u[j + 2] !== 4 || Math.round(v[i + 6] * 255) !== (id === 0 ? 202 : 179)) continue
      const x = u[j],
        y = u[j + 1]
      if (x > 0.0008) angles.add(Math.round((10 * y) / x))
    }
    assert.ok(angles.size > 4)
  }
})

test('小号手提包单提手、托特双提手，前片在包口以下独立采样', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  for (const id of [10, 11]) {
    const { vertices: v, texture } = garment(shape, id)
    const center = shape.reach + 0.014
    const handles = new Set()
    let face = 0
    for (let i = 0; i < v.length; i += stride) {
      const y = v[i + 1] + 0.5, depth = v[i + 2] - 0.03
      if (y > 0.399 && y < 0.417 && v[i] > center) {
        handles.add(Math.abs(depth) < 0.005 ? 0 : Math.sign(depth))
      }
      if (v[i + 11] < 0.7) continue
      assert.ok(depth > 0)
      assert.ok(v[i + 10] > 0.4 && v[i + 10] < 1)
      face++
    }
    assert.ok(texture && face > 1000)
    assert.deepEqual([...handles].sort(), id === 10 ? [0] : [-1, 1])
  }
})

test('乐福鞋保留皮横带中央狭缝，两只鞋都没有金属扣', () => {
  const { vertices: v } = garment(proportions(figureProfile({}, '女模'), {}), 8)
  const slits = [0, 0]
  for (let i = 0; i < v.length; i += stride) {
    assert.ok(v[i + 6] < 0.62)
    if (Math.abs(Math.abs(v[i]) - 0.065) > 0.01 || Math.abs(v[i + 2] - 0.054) > 0.0025) continue
    if (v[i + 12] < 0.25 && v[i + 1] > -0.464) slits[Number(v[i] > 0)]++
  }
  assert.ok(slits.every((count) => count > 5))
})

test('两只慢跑鞋都保留深色外底、浅灰包头和突出脚背的五处交叉鞋带', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  const { vertices: v } = garment(shape, 9)
  for (const side of [-1, 1]) {
    const crosses = Array.from({ length: 5 }, () => [])
    let sole = 0,
      cap = 0
    for (let i = 0; i < v.length; i += stride) {
      if (v[i] * side < 0) continue
      const y = v[i + 1] + 0.5,
        z = v[i + 2],
        red = Math.round(v[i + 6] * 255)
      if (y < 0.005 && red < 80) sole++
      if (z > 0.095 && y > 0.017 && red >= 180 && red <= 215) cap++
      if (Math.abs(v[i] - side * 0.065) > 0.0001 || red !== 248) continue
      for (let j = 0; j < 5; j++) {
        if (Math.abs(z - (0.0723 - 0.0074 * j)) < 0.0001) crosses[j].push(y)
      }
    }
    assert.ok(sole > 50 && cap > 10)
    const instep = [0.0325, 0.0363, 0.0401, 0.0444, 0.0484]
    crosses.forEach((pair, j) => {
      assert.equal(pair.length, 2)
      assert.ok(Math.abs(pair[0] - pair[1]) > 0.0009)
      assert.ok(Math.min(...pair) > instep[j] + 0.001)
    })
  }
})

test('上传鞋照按原图取色和检测系带，不套用同名样鞋细节', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  for (const id of [8, 9]) {
    const c = measureCloth(decode(readFileSync('assets/c' + id + '.png')))
    const item = { ...goods[id], photo: 'local' }
    const mesh = tailor(shape, item, c)
    assert.equal(mesh.texture, c.raw)
    assert.deepEqual(mesh.vertices, tailor(shape, { ...item, asset: undefined }, c).vertices)
    assert.ok(mesh.indices.length < garment(shape, id).indices.length)
  }
})

test('各版型的布料坐标与顶点一一对应，背缝没有跨越整片花纹的三角形', () => {
  const figure = proportions(figureProfile({}, '女模'), {})
  for (const g of goods) {
    if (g.slot === '包袋' || g.slot === '鞋履') continue
    const mesh = garment(figure, g.asset)
    const { clothUV, vertices, indices } = mesh
    assert.equal(clothUV.length, (3 * vertices.length) / stride)
    assert.ok(clothUV.every(Number.isFinite))
    assert.equal(stand(mesh, figure).clothUV, clothUV)
    for (let i = 0; i < indices.length; i += 3) {
      const a = clothUV[indices[i] * 3]
      const b = clothUV[indices[i + 1] * 3]
      const c = clothUV[indices[i + 2] * 3]
      assert.ok(Math.max(a, b, c) - Math.min(a, b, c) < 0.1, g.name)
    }
  }
})

test('开衫的四颗立体扣、门襟和内搭独立于针织底色，上传照片仍采用原图', () => {
  const figure = proportions(figureProfile({}, '女模'), {})
  const { clothUV, vertices, texture } = garment(figure, 0)
  const regions = new Set()
  const buttons = new Map()
  for (let i = 0, j = 0; i < clothUV.length; i += 3, j += stride) {
    const region = clothUV[i + 2]
    regions.add(region)
    if (region !== 4) continue
    const center = (vertices[j + 1] - clothUV[i + 1]).toFixed(5)
    const depths = buttons.get(center) ?? []
    depths.push(vertices[j + 2])
    buttons.set(center, depths)
    assert.equal(vertices[j + 11], 0)
    assert.ok(Math.abs(vertices[j]) < 0.01)
  }
  assert.deepEqual(regions, new Set([0, 1, 2, 3, 4]))
  assert.equal(buttons.size, 4)
  for (const depths of buttons.values())
    assert.ok(Math.max(...depths) - Math.min(...depths) > 0.003)
  const photo = tailor(figure, { ...goods[0], photo: 'local.png' }, measureCloth(texture))
  assert.ok(photo.vertices.some((v, i) => i < photo.sleeveOffset && i % stride === 11 && v > 0.9))
  assert.ok(!photo.clothUV.some((v, i) => i % 3 === 2 && v === 4))
})

test('针织物胸腰和袖管的花纹纵向连续，改变截面宽度时保持列坐标一致', () => {
  const figure = proportions(figureProfile({ 腰围: '64', 胸围: '93' }, '女模'), {})
  for (const id of [0, 2]) {
    const { clothUV } = garment(figure, id)
    for (const region of [0, 1]) {
      const rows = new Map()
      for (let i = 0; i < clothUV.length; i += 3) {
        const y = clothUV[i + 1]
        if (clothUV[i + 2] !== region || y < 0.575 || y > 0.72) continue
        const arcs = rows.get(y) ?? new Set()
        arcs.add(clothUV[i])
        rows.set(y, arcs)
      }
      const [ref, ...others] = rows.values()
      assert.ok(others.length > 5 && ref.size > 10)
      for (const row of others) assert.deepEqual(row, ref)
    }
  }
})

test('牛津衬衫的六粒纽扣与胸袋为单独裁片，领片和压线不依赖原图', () => {
  const figure = proportions(figureProfile({}, '男模'), {})
  const { vertices, clothUV, sleeveOffset } = garment(figure, 1)
  const buttons = new Set()
  const pocket = []
  const collar = []
  for (let i = 0, j = 0; j < sleeveOffset; i += 3, j += stride) {
    const region = clothUV[i + 2]
    const x = vertices[j]
    const y = vertices[j + 1] + 0.5
    if (region === 4) buttons.add((y - clothUV[i + 1]).toFixed(4))
    if (region !== 0 || vertices[j + 11] !== 0) continue
    // 胸袋有独立的片心坐标，左半边的经线在衣身正中线右侧。
    if (x > 0.02 && y > 0.65 && y < 0.75 && clothUV[i] < 0) pocket.push(vertices[j + 12])
    if (Math.abs(x) < 0.005 && y > 0.82 && vertices[j + 2] > 0.04) collar.push(x)
  }
  assert.equal(buttons.size, 6)
  assert.ok(pocket.length > 50 && Math.max(...pocket) - Math.min(...pocket) > 0.1)
  assert.ok(collar.length > 2)
})

test('直筒西裤随腿长合裆，脚口和膝线的宽度接近，前片在胯部平顺过渡', () => {
  for (const mode of ['女模', '男模']) {
    for (const 内侧腿长 of ['75', '85']) {
      const shape = proportions(figureProfile({ 内侧腿长 }, mode), {})
      const { vertices: v, clothUV: uv } = garment(shape, 4)
      const half = v.length / 2
      let foot, knee, depth
      // 逐层检查内侧缝，裆点以上两条裤管的左右半幅应沿正中线贴合。
      for (let start = 0; start < half; ) {
        const level = uv[(3 * start) / stride + 1]
        let end = start
        let left = Infinity,
          right = -Infinity,
          front = -Infinity
        while (end < half && uv[(end * 3) / stride + 1] === level) {
          left = Math.min(left, v[end])
          right = Math.max(right, v[end])
          front = Math.max(front, v[end + 2])
          end += stride
        }
        if (level >= shape.crotch - 0.026) {
          for (const i of [start, end - stride]) {
            assert.ok(Math.hypot(...[0, 1, 2].map((k) => v[i + k] - v[half + i + k])) < 0.00001)
          }
        }
        if (Math.abs(level - shape.crotch) < 0.004) depth = v[start + 2] / front
        if (!start) foot = right - left
        if (Math.abs(level - 0.276) < 0.003) knee = right - left
        start = end
      }
      assert.ok(depth > 0.86 && depth <= 1)
      assert.ok(foot > 0.085 && Math.abs(knee - foot) < 0.006)
    }
  }
})

test('短袖下摆有自然垂坠，最后一行条纹沿裁片完整闭合', () => {
  const shape = proportions(figureProfile({}, '男模'), {})
  const { vertices: v, clothUV: uv, sleeveOffset } = garment(shape, 3)
  const edge = [],
    row = []
  for (let i = 0; i < sleeveOffset; i += stride) {
    if (uv[(3 * i) / stride + 1] !== uv[1]) continue
    edge.push(v[i + 1])
    row.push(v[i + 10])
  }
  assert.ok(Math.max(...edge) - Math.min(...edge) > 0.01)
  assert.ok(Math.max(...row) - Math.min(...row) < 0.0001)
})

test('丰满预设给上臂和前臂分别放量，泡泡袖保持蓬松，长袖腕口贴近腕骨', () => {
  // 沿同一裁片行分别量横宽和纵深，排除双臂外移和左右站姿差异。
  function span({ vertices: v, clothUV: uv, sleeveOffset }, height, side, axis) {
    let lo = Infinity,
      hi = -Infinity
    for (let i = sleeveOffset; i < v.length; i += stride) {
      if (v[i] * side <= 0 || Math.abs(uv[(i / stride) * 3 + 1] - height) > 0.004) continue
      lo = Math.min(lo, v[i + axis])
      hi = Math.max(hi, v[i + axis])
    }
    assert.ok(hi > lo)
    return hi - lo
  }
  for (const [mode, full] of [
    ['女模', { 肩宽: '43', 胸围: '106', 腰围: '93', 臀围: '112' }],
    ['男模', { 肩宽: '48', 胸围: '115', 腰围: '104', 臀围: '119' }],
  ]) {
    const figures = [{}, full].map((p) => proportions(figureProfile(p, mode), {}))
    for (const id of [0, 1, 3, 12, 15]) {
      const [before, after] = figures.map((f) => garment(f, id))
      for (const side of [-1, 1]) {
        for (const axis of [0, 2]) {
          const size = (m, y) => span(m, y, side, axis)
          const gain = (y) => size(after, y) / size(before, y)
          const upper = gain(0.709)
          assert.ok(upper > 1.045 && upper < 1.29, mode + goods[id].name + ' 上臂 ' + upper)
          if (id === 15) assert.ok(size(after, 0.737) > size(after, 0.686) * 1.08)
          if (id === 3 || id === 15) continue
          const forearm = gain(0.581)
          assert.ok(forearm > 1.025 && forearm < upper, mode + goods[id].name + ' 前臂 ' + forearm)
          assert.ok(Math.abs(gain(0.489) - 1) < 0.02)
        }
      }
    }
  }
})

test('衬衫和针织袖口贴近腕骨，腰节收量，侧颈翻领靠近前片', () => {
  for (const mode of ['男模', '女模']) {
    const shape = proportions(figureProfile({}, mode), {})
    for (const id of [0, 1]) {
      const mesh = garment(shape, id)
      const { vertices: v, sleeveOffset } = mesh
      const bust = radius(mesh, 0.734, Math.PI / 2)
      const waist = radius(mesh, 0.638, Math.PI / 2)
      assert.ok(waist > shape.wa && waist < bust - 0.005)
      let depth = 0,
        width = 0,
        collar = 0
      for (let i = 0; i < v.length; i += stride) {
        const x = Math.abs(v[i]),
          y = v[i + 1] + 0.5
        if (i >= sleeveOffset && Math.abs(y - 0.478) < 0.0002) {
          depth = Math.max(depth, Math.abs(v[i + 2] - 0.013))
          width = Math.max(width, Math.abs(x - shape.arm(y)))
        }
        if (i < sleeveOffset && x < 0.007 && y > 0.807 && y < 0.814)
          collar = Math.max(collar, v[i + 2])
      }
      assert.ok(width > 0.012 && width < 0.0185 && depth > 0.015 && depth < 0.0215)
      if (id === 1) assert.ok(collar > 0.04 && collar < 0.052)
    }
  }
})

test('宽肩窄胸时袖山始终与衣身相接', () => {
  const shape = proportions({ ...figureProfile({}, '女模'), 肩宽: '49', 胸围: '80' }, {})
  for (const id of [0, 1, 3]) {
    const { vertices: v, sleeveOffset } = garment(shape, id)
    for (const h of [0.724, 0.744, 0.765, 0.79]) {
      let body = 0,
        sleeve = Infinity
      for (let i = 0; i < v.length; i += stride) {
        if (Math.abs(v[i + 1] + 0.5 - h) > 0.0026 || v[i] < 0) continue
        if (i < sleeveOffset) body = Math.max(body, v[i])
        else sleeve = Math.min(sleeve, v[i])
      }
      assert.ok(body - sleeve > 0.004, goods[id].name + ' 袖山断开于 ' + h)
    }
  }
})
