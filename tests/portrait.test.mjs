import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { humanMesh, figureProfile } from '../src/human.ts'
import { proportions, vertexFloats } from '../src/tailor.ts'
import { stand } from '../src/pose.ts'
import { hairCloud } from '../src/fibers.ts'

for (const mode of ['女模', '男模']) {
  const sex = mode === '女模' ? 'female' : 'male'
  const parts = JSON.parse(readFileSync('assets/figure/' + sex + '.json', 'utf8'))
  const figure = proportions(figureProfile({}, mode), {})
  const model = humanMesh(parts, [], figure, mode)
  test(mode + '颈根与肩背之间保留连续的皮肤曲面，摆姿后不会折回或压扁', () => {
    const raw = Buffer.from(parts[0][0], 'base64')
    const source = (i, k) => raw.readInt16LE(i * 14 + k * 2) / 29000
    const { vertices, indices } = stand(model.parts[0], figure)
    const target = (i, k) => vertices[i * vertexFloats + k]
    const normal = (read, a, b, c) => {
      const edge = (i) => [0, 1, 2].map((k) => read(i, k) - read(a, k))
      const [x, y, z] = edge(b)
      const [u, v, w] = edge(c)
      return [y * w - z * v, z * u - x * w, x * v - y * u]
    }
    let count = 0
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2]
      const h = (source(a, 1) + source(b, 1) + source(c, 1)) / 3
      if (h < 0.825 || h > 0.85) continue
      const before = normal(source, a, b, c)
      const after = normal(target, a, b, c)
      const area = Math.hypot(...before)
      if (area < 1e-9) continue
      const ratio = Math.hypot(...after) / area
      const dot = before.reduce((s, n, k) => s + n * after[k], 0)
      assert.ok(ratio > 0.22, '肩颈面片面积比过小 ' + ratio)
      assert.ok(dot > 0, '肩颈面片翻转')
      count++
    }
    assert.ok(count > 300)
  })
  test(mode + '下颌底缘从颏下向喉部缓降', () => {
    const v = model.parts[0].vertices
    const floor = (near, far) => {
      let height = Infinity
      for (let i = 0; i < v.length; i += vertexFloats) {
        const y = v[i + 1] + 0.5
        if (Math.abs(v[i]) < 0.006 && y > 0.84 && y < 0.89 && v[i + 2] > near && v[i + 2] < far)
          height = Math.min(height, y)
      }
      return height
    }
    const rise = floor(0.036, 0.044) - floor(0.024, 0.031)
    assert.ok(rise > 0.0012 && rise < 0.006, '颏颈高差 ' + rise)
  })
  test(mode + '睑缘露出角膜，眉片透明度低于睫毛，左右眼开合幅度接近', () => {
    const [body, , brow, lash] = model.parts
    const openings = []
    for (const side of [-1, 1]) {
      let upper = 1,
        lower = 0
      const v = body.vertices
      for (let i = 0; i < v.length; i += vertexFloats) {
        const x = v[i] * side
        const h = v[i + 1] + 0.5
        if (x < 0.016 || x > 0.02 || v[i + 2] < 0.049) continue
        if (h < 0.9295) lower = Math.max(lower, h)
        else upper = Math.min(upper, h)
      }
      openings.push(upper - lower)
    }
    assert.ok(openings.every((d) => d > 0.0037 && d < 0.0058))
    assert.ok(Math.abs(openings[0] - openings[1]) < 0.0005)
    for (const id of brow.indices) assert.ok(brow.vertices[id * vertexFloats + 11] < 0.5)
    for (const id of lash.indices) assert.equal(lash.vertices[id * vertexFloats + 11], 1)
  })
  test(mode + '两侧额角和耳前有半透明细发，点数受控，重新生成的位置相同', () => {
    const { pts, count } = hairCloud(mode === '男模')
    assert.ok(count < 10000)
    assert.deepEqual(pts, hairCloud(mode === '男模').pts)
    for (const side of [-1, 1]) {
      let temple = 0,
        fringe = 0
      for (let j = 0; j < pts.length; j += 13) {
        const x = pts[j] * side,
          h = pts[j + 1] + 0.5,
          z = pts[j + 2]
        if (x < 0 || pts[j + 6] > 0.4) continue
        if (h > 0.9 && h < 0.932 && z > 0.017 && x > 0.035) temple++
        if (h > 0.95 && h < 0.968 && z > 0.052 && x < 0.025) fringe++
      }
      assert.ok(temple > 120 && fringe > 180)
    }
  })
  test(mode + '左右眼角膜的虹膜中心对齐，主灯反射方向一致', () => {
    const { vertices } = model.parts[1]
    const centers = []
    for (const sign of [-1, 1]) {
      const cornea = []
      for (let j = 0; j < vertices.length; j += vertexFloats) {
        if (sign * vertices[j] > 0 && vertices[j + 2] > 0.043)
          cornea.push([vertices[j], vertices[j + 1], vertices[j + 9], vertices[j + 10]])
      }
      cornea.sort((a, b) => a[0] - b[0])
      const iris = cornea.filter(([, , u, v]) => Math.hypot(u - 0.291, v - 0.709) < 0.02)
      assert.ok(iris.length > 0)
      centers.push(iris.reduce((h, point) => h + point[1], 0) / iris.length)
      for (let i = 1; i < cornea.length; i++) assert.ok(cornea[i][2] >= cornea[i - 1][2])
    }
    assert.ok(Math.abs(centers[0] - centers[1]) < 0.0002)
  })
  test(mode + '保留原始手臂骨骼混合权重', () => {
    const source = Buffer.from(parts[0][0], 'base64')
    const weights = model.parts[0].armWeights
    assert.equal(weights.length, source.length / 14)
    assert.ok(weights.some((n) => n > 0 && n < 255))
    for (let i = 0; i < weights.length; i++) assert.equal(weights[i], source[i * 14 + 10])
  })
  test(mode + '从下巴至脸颊的面片和同高度发网没有异常拉长的边', () => {
    // 只比较原始几何边长与变形后边长，保留原网格的天然不对称。
    for (const part of [0, 4]) {
      const { vertices, indices, slot } = model.parts[part]
      const data = Buffer.from(parts[part][0], 'base64')
      const source = (i, axis) => data.readInt16LE(i * 14 + 2 * axis) / 29000
      const target = (i, axis) => vertices[i * vertexFloats + axis]
      const distance = (get, a, b) =>
        Math.hypot(...[0, 1, 2].map((axis) => get(a, axis) - get(b, axis)))
      let checked = 0
      for (let i = 0; i < indices.length; i++) {
        const a = indices[i]
        const b = indices[i % 3 === 2 ? i - 2 : i + 1]
        const region = (j) =>
          source(j, 1) >= 0.862 && source(j, 1) <= 0.931 && (part === 4 || source(j, 2) > 0.024)
        if (!region(a) || !region(b)) continue
        const length = distance(source, a, b)
        if (length < 0.0005) continue
        const stretch = distance(target, a, b) / length
        assert.ok(stretch > 0.5 && stretch < 1.4, slot + '局部边长比例异常 ' + stretch)
        checked++
      }
      assert.ok(checked > 100)
    }
  })
  test(mode + '发片上的梳理方向连续有效，颅顶偏分和发尾垂坠使用不同切线', () => {
    const { vertices, indices } = model.parts[4]
    let sweep = 0,
      tail = 0,
      falling = 0
    for (const id of new Set(indices)) {
      const i = id * vertexFloats
      const y = vertices[i + 1] + 0.5
      const length = Math.hypot(vertices[i + 6], vertices[i + 7], vertices[i + 8])
      assert.ok(Math.abs(length - 1) < 0.00001)
      if (y > 0.9 && Math.abs(vertices[i + 6]) > 0.46) sweep++
      if (y < 0.82) {
        tail++
        if (vertices[i + 7] < -0.6) falling++
      }
      assert.ok(vertices[i + 12] >= 0 && vertices[i + 12] <= 1)
      if (y > (mode === '女模' ? 0.81 : 0.922)) assert.equal(vertices[i + 12], 0)
      if (y < 0.67) assert.ok(vertices[i + 12] > 0.9)
    }
    assert.ok(sweep > 100)
    if (mode === '女模') assert.ok(tail > 100 && falling > tail * 0.94)
    else assert.equal(tail, 0)
  })
  if (mode === '男模') {
    test('短发只在颈后和耳后渐薄，旋转后保留相同发脚位置', () => {
      const hair = model.parts[4]
      const posed = stand(hair, figure)
      let tips = 0,
        transition = 0
      for (const id of new Set(hair.indices)) {
        const i = id * vertexFloats,
          w = hair.vertices[i + 12]
        assert.equal(posed.vertices[i + 12], w)
        if (hair.vertices[i + 2] >= -0.005) assert.equal(w, 0)
        if (w > 0.86) tips++
        if (w > 0.2 && w < 0.74) transition++
      }
      assert.ok(tips > 10 && transition > 20, [tips, transition].join(','))
    })
  }
  test(mode + '分层发根贴合颅顶曲面，旋转到侧面没有竖起的发束', () => {
    const { pts } = hairCloud(mode === '男模')
    const top = mode === '男模' ? 1.002 : 0.998
    let checked = 0
    for (let i = 0; i < pts.length; i += 13) {
      const x = pts[i],
        y = pts[i + 1] + 0.5,
        z = pts[i + 2]
      if (y < 0.973) continue
      const surface = top - 10.1 * x * x - 6.7 * z * z
      assert.ok(y < surface + 0.001, '发根超出头顶曲面 ' + (y - surface))
      checked++
    }
    assert.ok(checked > 300)
  })
  if (mode === '女模') {
    test('后脑到肩胛有连续的细发层，颈后发网不突起，衣领前没有悬空长发', () => {
      const { pts } = hairCloud(false)
      const levels = new Set()
      for (let i = 0; i < pts.length; i += 13) {
        const y = pts[i + 1] + 0.5,
          z = pts[i + 2]
        if (y > 0.8 && y < 0.94 && z < -0.047) levels.add(Math.floor(y * 50))
        if (y < 0.84) assert.ok(z < 0.01)
      }
      for (let h = 40; h < 47; h++) assert.ok(levels.has(h))
      const { vertices, indices } = model.parts[4]
      let checked = 0
      for (const id of new Set(indices)) {
        const j = id * vertexFloats
        const y = vertices[j + 1] + 0.5
        if (y > 0.817 && y < 0.855) {
          assert.ok(vertices[j + 2] > -0.08)
          checked++
        }
      }
      assert.ok(checked > 100)
    })
    test('左右两侧的披发均保留内外两层，弯曲的细发不伸出颈后轮廓', () => {
      const { vertices, indices } = model.parts[4]
      const visible = new Set(indices)
      for (const side of [-1, 1]) {
        const layers = []
        for (const id of visible) {
          const j = id * vertexFloats
          const h = vertices[j + 1] + 0.5
          if (vertices[j] * side > 0.032 && h > 0.83 && h < 0.842) layers.push(vertices[j + 2])
        }
        assert.ok(layers.length > 20)
        assert.ok(Math.max(...layers) - Math.min(...layers) > 0.03, '颈侧发网挤成一束')
      }
      const { pts } = hairCloud(false)
      for (let j = 0; j < pts.length; j += 13) {
        const h = pts[j + 1] + 0.5,
          z = pts[j + 2]
        if (h > 0.814 && h < 0.85 && z < -0.032) {
          assert.ok(z - 2.2 * Math.sqrt(pts[j + 12]) > -0.09, '颈后细发尾部外挑')
        }
      }
    })
    test('长发丝带按整片筛除，保留发网的三角形不产生破口', () => {
      const data = Buffer.from(parts[4][1], 'base64')
      const { indices } = model.parts[4]
      const visible = new Set(indices)
      assert.ok(indices.length < data.length / 2)
      assert.ok(indices.length > (data.length / 2) * 0.7)
      const expected = []
      for (let offset = 0; offset < data.length; offset += 6) {
        const face = [0, 2, 4].map((delta) => data.readUInt16LE(offset + delta))
        if (face.some((id) => visible.has(id))) expected.push(...face)
      }
      assert.deepEqual([...indices], expected)
    })
    test('长发发梢在发网末端自然散开，中央和两侧均有高斯发束', () => {
      const bottom = model.parts[4].vertices.reduce(
        (min, v, i) => (i % vertexFloats === 1 ? Math.min(min, v) : min),
        Infinity,
      )
      const { pts } = hairCloud(false)
      const areas = new Set()
      for (let i = 0; i < pts.length; i += 13)
        if (pts[i + 1] < bottom - 0.015 && pts[i + 2] < 0) areas.add(Math.round(pts[i] / 0.015))
      for (const area of [-2, -1, 0, 1, 2]) assert.ok(areas.has(area))
    })
  }
}
