import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { goods } from '../src/engine.ts'
import { proportions, tailor, vertexFloats as stride } from '../src/tailor.ts'

function positions(mesh, filter) {
  const pts = []
  for (let i = 0; i < mesh.vertices.length; i += stride) {
    const v = mesh.vertices
    const xyz = [v[i], v[i + 1] + 0.5, v[i + 2]]
    if (filter(xyz, i / stride)) pts.push(xyz)
  }
  return pts
}

// 顶点密度在指节、裤缝处差别很大，按截面两端的中点来量轮廓中心。
function centerXZ(points) {
  assert.ok(points.length > 0)
  return [0, 2].map((axis) => {
    const values = points.map((p) => p[axis])
    return (Math.min(...values) + Math.max(...values)) / 2
  })
}

test('肩线和骨盆反向倾斜，承重侧髋部位于两肩中心外侧', () => {
  const vertices = new Float32Array(4 * stride)
  for (const [i, y] of [0.785, 0.51].entries()) {
    vertices.set([-0.1, y - 0.5, 0], 2 * i * stride)
    vertices.set([0.1, y - 0.5, 0], (2 * i + 1) * stride)
  }
  const posed = stand({ slot: '人体', vertices, indices: new Uint16Array() })
  const [a, b, c, d] = positions(posed, () => true)
  assert.ok(b[1] - a[1] > 0.007 && b[1] - a[1] < 0.015)
  assert.ok(c[1] - d[1] > 0.006 && c[1] - d[1] < 0.014)
  const shift = (a[0] + b[0] - c[0] - d[0]) / 2
  assert.ok(shift > 0.006 && shift < 0.015)
})

test('更改身材后脸型、眼睛、睫毛、眉毛和发网保持原有坐标', () => {
  for (const [mode, file] of [
    ['女模', 'female'],
    ['男模', 'male'],
  ]) {
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8'))
    const head = (profile) => {
      const shape = proportions(figureProfile(profile, mode), {})
      return humanMesh(data, [], shape, mode).parts.map((mesh, part) =>
        positions(stand(mesh, shape), (_, i) => part > 0 || mesh.vertices[i * stride + 1] > 0.38),
      )
    }
    assert.deepEqual(head({}), head({ 身高: '184', 肩宽: '47', 腰围: '91', 臀围: '116' }))
  }
})

test('下颌与领口保持间距，颈部微屈时下巴到颈根的三角面不翻转、不塌陷', () => {
  for (const [mode, file, top] of [
    ['女模', 'female', 0],
    ['男模', 'male', 1],
  ]) {
    const shape = proportions(figureProfile({}, mode), {})
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8'))
    const { parts } = humanMesh(data, [], shape, mode)
    const skin = parts[0]
    const body = stand(skin, shape)
    const collar = stand(tailor(shape, goods[top]), shape)
    const hair = stand(parts[4], shape)
    const highest = (points) => Math.max(...points.map((p) => p[1]))
    const chin = (mesh) =>
      Math.min(
        ...positions(mesh, ([x, y, z]) => Math.abs(x) < 0.017 && y > 0.84 && z > 0.04).map(
          (p) => p[1],
        ),
      )
    const tip = chin(body)
    const crown = highest(positions(hair, ([, y]) => y > 0.96))
    const rim = highest(positions(collar, ([x, , z]) => Math.abs(x) < 0.015 && z > 0))
    const gap = (tip - rim) / (crown - tip)
    assert.ok(gap > 0.13 && gap < 0.35, mode + ' 领口间距与头高之比 ' + gap)
    assert.ok(chin(skin) - tip > 0.009 && chin(skin) - tip < 0.017)

    // 比较同一面摆姿前后的有向面积，避免喉部局部过度压缩或折回。
    const { indices } = skin
    let checked = 0
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * stride
      if (skin.vertices[a + 1] < 0.32 || skin.vertices[a + 1] > 0.39) continue
      const b = indices[i + 1] * stride
      const c = indices[i + 2] * stride
      const normal = (v) => {
        const edge = (j) => [0, 1, 2].map((k) => v[j + k] - v[a + k])
        const [x, y, z] = edge(b)
        const [u, w, t] = edge(c)
        return [y * t - z * w, z * u - x * t, x * w - y * u]
      }
      const before = normal(skin.vertices)
      const after = normal(body.vertices)
      if (Math.hypot(...before) < 1e-9) continue
      const area = Math.hypot(...after) / Math.hypot(...before)
      assert.ok(area > 0.46 && area < 1.3)
      assert.ok(before.reduce((sum, value, k) => sum + value * after[k], 0) > 0)
      checked++
    }
    assert.ok(checked > 500)
  }
})

test('轻微低头时面部、眼球、眉毛、睫毛和发网在同一支点等比转动', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  const data = JSON.parse(readFileSync('assets/figure/female.json', 'utf8'))
  const { parts } = humanMesh(data, [], shape, '女模')
  const anchors = parts.map((part) => {
    const j = part.vertices.findIndex((v, i) => i % stride === 0 && part.vertices[i + 1] > 0.405)
    assert.ok(j >= 0, part.slot)
    const point = (mesh) => mesh.vertices.slice(j, j + 3)
    return [point(part), point(stand(part, shape))]
  })
  const scale = (a, b) => {
    const distance = (i) => Math.hypot(...a[i].map((value, k) => value - b[i][k]))
    return distance(1) / distance(0)
  }
  const ratio = scale(anchors[0], anchors[1])
  assert.ok(ratio > 1 && ratio < 1.07)
  for (let i = 1; i < anchors.length; i++)
    for (let j = 0; j < i; j++) assert.ok(Math.abs(scale(anchors[i], anchors[j]) - ratio) < 0.00002)
})

test('放松站立时肘尖靠近上臂中线，腕部垂在髋外，指尖没有向大腿中间偏折', () => {
  for (const [mode, file] of [
    ['女模', 'female'],
    ['男模', 'male'],
  ]) {
    const shape = proportions(figureProfile({}, mode), {})
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8'))
    const body = stand(humanMesh(data, [], shape, mode).parts[0], shape)
    const tips = []
    for (const sign of [-1, 1]) {
      const hand = positions(body, ([x], i) => x * sign > 0 && body.armWeights[i] > 220)
      tips.push(Math.min(...hand.map((p) => p[1])))
      const section = (h) =>
        centerXZ(
          positions(
            body,
            ([x, y], i) => sign * x > 0 && body.armWeights[i] > 220 && Math.abs(y - h) < 0.008,
          ),
        )
      const [arm, elbow, wrist, fingers] = [0.7, 0.636, 0.492, 0.415].map(section)
      assert.ok(Math.abs(elbow[0] - arm[0]) < 0.016)
      assert.ok(Math.abs(wrist[0] - elbow[0]) < 0.016)
      assert.ok(sign * wrist[0] > shape.hip + 0.013)
      assert.ok(Math.abs(fingers[0] - wrist[0]) < 0.014)
      assert.ok(wrist[1] - elbow[1] > 0.025 && wrist[1] - elbow[1] < 0.055)
    }
    const offset = Math.abs(tips[1] - tips[0])
    assert.ok(offset > 0.011 && offset < 0.023)
  }
})

test('男女模特在不同肩胸比例下前臂都比上臂细，腕掌交界保留原有宽度', () => {
  for (const [mode, file] of [
    ['女模', 'female'],
    ['男模', 'male'],
  ]) {
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8')).slice(0, 1)
    for (const profile of [
      {},
      { 肩宽: '34', 胸围: '75' },
      { 肩宽: '49', 胸围: '80' },
      { 肩宽: '46', 胸围: '118' },
    ]) {
      const f = proportions(figureProfile(profile, mode), {})
      const { vertices: v, armWeights, indices } = stand(humanMesh(data, [], f, mode).parts[0], f)
      // 按三角形边与测量面的交点取截面外径，避免手臂斜放时把轴向长度算作臂围。
      for (const sign of [-1, 1]) {
        const width = (h) => {
          let lo = Infinity,
            hi = -Infinity
          for (let i = 0; i < indices.length; i++) {
            const id = indices[i],
              a = id * stride
            if (armWeights[id] < 220 || sign * v[a] < 0) continue
            const b = indices[i % 3 === 2 ? i - 2 : i + 1] * stride
            const lower = v[a + 1] + 0.5,
              upper = v[b + 1] + 0.5
            if (lower > h || upper <= h) continue
            const x = v[a] + ((v[b] - v[a]) * (h - lower)) / (upper - lower)
            lo = Math.min(lo, x)
            hi = Math.max(hi, x)
          }
          return hi - lo
        }
        const thickest = Math.max(...Array.from({ length: 11 }, (_, i) => width(0.56 + 0.005 * i)))
        const fraction = thickest / width(0.71)
        assert.ok(fraction > 0.78 && fraction < 0.955, mode + ' 前臂和上臂宽度比 ' + fraction)
        const wrist = width(0.49) / thickest
        assert.ok(wrist > 0.36 && wrist < 0.74, mode + ' 腕部与前臂宽度比 ' + wrist)
      }
    }
  }
})

test('错步时三种裤型的膝部都沿髋踝连线微屈，正面不内扣，侧面不鼓包', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  for (const id of [4, 5, 7]) {
    const trousers = stand(tailor(shape, goods[id]), shape)
    const split = trousers.vertices.length / stride / 2
    for (const back of [true, false]) {
      const section = (h) =>
        centerXZ(positions(trousers, ([, y], i) => i < split === back && Math.abs(y - h) < 0.006))
      const ankle = section(0.08)
      const hip = section(0.43)
      for (const h of [0.16, 0.21, 0.265, 0.32, 0.375]) {
        const t = (h - 0.08) / (0.43 - 0.08)
        const [dx, dz] = section(h).map((v, i) => v - (ankle[i] + t * (hip[i] - ankle[i])))
        assert.ok(Math.abs(dx) < 0.008, goods[id].name + ' 横向偏移 ' + dx)
        assert.ok(Math.abs(dz) < (back ? 0.008 : 0.014), goods[id].name + ' 前后偏移 ' + dz)
      }
    }
  }
})

test('双脚前后错开，后跟和前掌在同一地面，鞋底中心与棚拍接触阴影对齐', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  for (const shoes of goods.filter((g) => g.slot === '鞋履')) {
    const posed = stand(tailor(shape, shoes), shape)
    for (const [u, v] of [
      [-0.06, -0.006],
      [0.044, 0.093],
    ]) {
      const sole = positions(posed, ([x, h]) => x * u > 0 && h < 0.004)
      assert.ok(sole.every(([, h]) => h >= -1e-6))
      assert.ok(sole.some(([, h, z]) => h < 0.0002 && z < v - 0.055))
      assert.ok(sole.some(([, h, z]) => h < 0.0002 && z > v + 0.04))
      const center = (axis) => sole.reduce((s, p) => s + p[axis], 0) / sole.length
      assert.ok(Math.abs(center(0) - u) < 0.003 && Math.abs(center(2) - v) < 0.004)
    }
  }
})

test('男女模特穿脱外套时，持包手与提手保持接触，另一只手不受影响', () => {
  for (const mode of ['女模', '男模']) {
    const asset = mode === '男模' ? 'male' : 'female'
    const shape = proportions(figureProfile({}, mode), {})
    const data = JSON.parse(readFileSync('assets/figure/' + asset + '.json', 'utf8'))
    const body = humanMesh(data, [], shape, mode).parts[0]
    const hand =
      (sign) =>
      ([x, y], i) =>
        body.armWeights[i] > 220 && x * sign > 0 && y < 0.47
    for (const coat of [false, true]) {
      const carrying = stand(body, shape, coat, true)
      const resting = stand(body, shape, coat, false)
      assert.deepEqual(positions(carrying, hand(-1)), positions(resting, hand(-1)))
      const fingers = positions(carrying, hand(1))
      for (const bag of goods.filter((g) => g.slot === '包袋')) {
        const held = stand(tailor(shape, bag), shape, coat, true)
        const top = positions(held, ([, y]) => y > 0.443)
        const touches = top.filter(([x, y, z]) =>
          fingers.some(([a, b, c]) => (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 < 0.004 ** 2),
        )
        assert.ok(touches.length > 20, mode + ' ' + bag.name)
      }
    }
  }
})

test('站姿保留服装中线，胸前和腰部不会产生大幅偏斜', () => {
  for (const mode of ['女模', '男模']) {
    const shape = proportions(figureProfile({}, mode), {})
    for (const id of [0, 1, 3]) {
      const shirt = tailor(shape, goods[id])
      const posed = stand(shirt, shape)
      const center = (h) => {
        let nearest = Infinity
        let x = 0
        const v = shirt.vertices
        for (let j = 0; j < shirt.sleeveOffset; j += stride) {
          const distance = Math.hypot(v[j], v[j + 1] + 0.5 - h)
          if (v[j + 2] <= 0 || distance >= nearest) continue
          nearest = distance
          x = posed.vertices[j]
        }
        assert.ok(nearest < 0.01)
        return x
      }
      assert.ok(Math.abs(center(0.75) - center(0.55)) < 0.012, goods[id].name)
    }
  }
})

test('阔腿裤错步时两侧内缝保持连续，三角面边长不会异常放大或塌缩', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  const trousers = tailor(shape, goods[7])
  const posed = stand(trousers, shape)
  const { indices } = trousers
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i] * stride
    const b = indices[i % 3 === 2 ? i - 2 : i + 1] * stride
    const length = (v) => Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2])
    const before = length(trousers.vertices)
    if (before < 0.00001) continue
    const ratio = length(posed.vertices) / before
    assert.ok(ratio > 0.6 && ratio < 1.5, '内缝边长系数 ' + ratio)
  }
})

test('手腕、虎口和指节自然弯曲，握包与空手都保持皮肤边长', () => {
  for (const mode of ['女模', '男模']) {
    const shape = proportions(figureProfile({}, mode), {})
    const file = mode === '男模' ? 'male' : 'female'
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8'))
    const body = humanMesh(data, [], shape, mode).parts[0]
    const { vertices, indices, armWeights } = body
    for (const [coat, grip, skirt] of [
      [false, false, false],
      [false, false, true],
      [false, true, false],
      [true, true, true],
    ]) {
      const posed = stand(body, shape, coat, grip, skirt).vertices
      const count = [0, 0]
      for (let k = 0; k < indices.length; k++) {
        const a = indices[k] * stride
        if (armWeights[indices[k]] < 220 || vertices[a + 1] > 0.005) continue
        const b = indices[k % 3 === 2 ? k - 2 : k + 1] * stride
        const length = (v) => Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2])
        const before = length(vertices)
        if (before < 0.0001) continue
        const ratio = length(posed) / before
        assert.ok(ratio > 0.65 && ratio < 1.4, mode + ' 手部边长比例 ' + ratio)
        count[vertices[a] < 0 ? 0 : 1]++
      }
      assert.ok(count.every((n) => n > 1000))
    }
  }
})

test('肘关节两边的袖管切线连续，换到蓬松裙装会避开手背', () => {
  const shape = proportions(figureProfile({}, '女模'), {})
  const samples = [0.646, 0.636, 0.626, 0.477]
  const vertices = new Float32Array(samples.length * stride)
  for (let i = 0; i < samples.length; i++) {
    const h = samples[i]
    vertices.set(
      [-shape.arm(h), h - 0.5, -0.009 + 0.022 * Math.max(0, (0.636 - h) / 0.159)],
      i * stride,
    )
  }
  const sleeve = { slot: '上衣', vertices, indices: new Uint16Array(), sleeveOffset: 0 }
  const points = (skirt) => positions(stand(sleeve, shape, false, false, skirt), () => true)
  const [a, b, c, wrist] = points(false)
  const turn = Math.hypot(...b.map((v, i) => a[i] - 2 * v + c[i]))
  assert.ok(turn < 0.0025, '肘关节出现尖角 ' + turn)
  const other = points(true)[3]
  assert.ok(Math.abs(other[0]) > Math.abs(wrist[0]) + 0.008 && other[2] > wrist[2] + 0.01)
})
