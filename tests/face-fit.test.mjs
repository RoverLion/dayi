import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fitPortrait, applyPortrait } from '../src/faceFit.ts'
import { figureProfile, humanMesh } from '../src/human.ts'
import { proportions, vertexFloats as stride } from '../src/tailor.ts'

// 用合成的标定点和棋盘色块，验证横竖图、轻微倾斜和三维五官配准，不读取私人照片。
function fixture(roll = 0, span = 123) {
  const width = 430,
    height = 570
  const c = Math.cos(roll) * span,
    s = Math.sin(roll) * span
  const at = (x, y, z = 0) => ({
    x: (214 + x * c - y * s) / width,
    y: (240 + y * c + x * s) / height,
    z: (z * span) / width,
  })
  const points = Array.from({ length: 478 }, () => at(0, 0))
  for (const [i, j, x, y] of [
    [33, 263, 0.76, 0],
    [133, 362, 0.23, 0],
    [468, 473, 0.5, 0],
    [234, 454, 1.16, 0.24],
    [172, 397, 0.84, 1.21],
    [61, 291, 0.42, 1.12],
    [98, 327, 0.31, 0.72],
  ]) {
    points[i] = at(-x, y)
    points[j] = at(x, y)
  }
  points[10] = at(0, -1.13)
  points[152] = at(0, 1.81)
  points[1] = at(0, 0.6, -0.26)
  points[2] = at(0, 0.76, -0.22)
  points[13] = points[14] = at(0, 1.12)
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = ((x - 214) * c + (y - 240) * s) / span ** 2
      const v = ((y - 240) * c - (x - 214) * s) / span ** 2
      const eye = Math.abs(v) < 0.08 && Math.abs(Math.abs(u) - 0.5) < 0.08
      const lips = Math.abs(u) < 0.3 && Math.abs(v - 1.12) < 0.025
      const background = Math.abs(u) > 1.15 || v < -1.25 || v > 1.9
      const rgb = background
        ? [0, 0, 255]
        : eye
        ? [37, 28, 25]
        : lips
        ? [213, 31, 67]
        : [202, 163, 134]
      data.set([...rgb, 255], (y * width + x) * 4)
    }
  return { points, raw: { width, height, data } }
}

function pixel(texture, x, y) {
  const i = (y * texture.width + x) * 4
  return [...texture.data.subarray(i, i + 3)]
}

test('倾斜正面照自动扶正，局部纹理保留双眼与唇色，边缘不包含背景', () => {
  const { points, raw } = fixture(0.19)
  const fit = fitPortrait(points, raw)
  assert.deepEqual(Object.keys(fit).sort(), ['shape', 'skin', 'texture'])
  assert.deepEqual([fit.texture.width, fit.texture.height], [384, 512])
  assert.notEqual(fit.texture.data.buffer, raw.data.buffer)
  assert.deepEqual(pixel(fit.texture, 0, 0), fit.skin)
  assert.deepEqual(pixel(fit.texture, 380, 409), fit.skin)
  assert.ok(pixel(fit.texture, 132, 222)[0] < 65 && pixel(fit.texture, 258, 222)[0] < 65)
  assert.ok(pixel(fit.texture, 196, 359)[1] < 60)
  assert.ok(fit.shape.nose > 0 && fit.shape.depth > 0 && fit.shape.jaw < 0)
  assert.ok(Object.values(fit.shape).every(Number.isFinite))
})

test('倾斜照片的两个嘴角独立控制三维唇线，中央和对侧保持不变', () => {
  const { points, raw } = fixture(0.16)
  const raised = points.map((p, i) =>
    i === 61
      ? { ...p, x: p.x + (9 * Math.sin(0.16)) / raw.width, y: p.y - (9 * Math.cos(0.16)) / raw.height }
      : p,
  )
  const neutral = fitPortrait(points, raw)
  const lifted = fitPortrait(raised, raw)
  assert.ok(lifted.shape.leftCorner > 0.001)
  assert.equal(lifted.shape.rightCorner, neutral.shape.rightCorner)
  const parts = JSON.parse(readFileSync('assets/figure/female.json', 'utf8'))
  const figure = proportions(figureProfile({}, '女模'), {})
  const load = (fit) => applyPortrait(humanMesh(parts, [], figure, '女模'), fit, '女模').parts[0].vertices
  const a = load(neutral)
  const b = load(lifted)
  let moved = 0
  for (let i = 0; i < a.length; i += stride) {
    if (a[i] >= -0.001) assert.equal(a[i + 1], b[i + 1])
    if (a[i] < -0.01 && b[i + 1] > a[i + 1] + 0.001) moved++
  }
  assert.ok(moved > 3)
})

test('人脸缺失、过小、倾斜、超出边界和起伏异常时给出中文提示', () => {
  const { points, raw } = fixture()
  const invalid = (index, value) => points.map((p, i) => (i !== index ? p : { ...p, ...value }))
  assert.throws(() => fitPortrait(points.slice(0, 468), raw), /识别不完整/)
  assert.throws(() => fitPortrait(invalid(468, { x: NaN }), raw), /识别不完整/)
  assert.throws(() => fitPortrait(fixture(0, 22).points, raw), /人脸太小/)
  assert.throws(() => fitPortrait(fixture(0.45).points, raw), /摆正头部/)
  assert.throws(() => fitPortrait(invalid(10, { y: -0.1 }), raw), /完整入镜/)
  assert.throws(() => fitPortrait(invalid(234, { z: 0.6 }), raw), /正对镜头/)
  assert.throws(() => fitPortrait(invalid(152, { y: 0.59 }), raw), /比例异常/)
  assert.throws(() => fitPortrait(points, { ...raw, width: 13 }), /照片尺寸/)
})

for (const mode of ['女模', '男模', '白模', '男性白模']) {
  test(mode + '五官在三维空间变化，颈部、发网、共享图集和身体位置保持不变', () => {
    const { points, raw } = fixture()
    const fit = fitPortrait(points, raw)
    const filename = mode.startsWith('男') ? 'male' : 'female'
    const data = JSON.parse(readFileSync('assets/figure/' + filename + '.json', 'utf8'))
    const shape = proportions(figureProfile({}, mode), {})
    const white = mode.endsWith('白模')
    const atlas = { width: 1, height: 1, data: new Uint8Array([67, 89, 1, 255]) }
    const human = humanMesh(white ? data.slice(0, 2) : data, white ? [] : [atlas], shape, mode)
    const before = human.parts.map((p) => p.vertices.slice())
    const result = applyPortrait(human, fit, mode)
    assert.equal(result, human)
    assert.deepEqual([...atlas.data], [67, 89, 1, 255])
    const skin = result.parts[0]
    if (white) {
      assert.equal(skin.texture, undefined)
      assert.equal(skin.material, 'clay')
    } else {
      assert.notEqual(skin.texture, atlas)
      assert.equal(skin.texture.width, 768)
      assert.deepEqual(result.parts[4].vertices, before[4])
      const [cx, cy] = mode === '男模' ? [578, 355] : [196, 359]
      assert.ok(pixel(skin.texture, cx, cy)[1] < 60)
    }
    for (let part = 0; part < Math.min(4, result.parts.length); part++) {
      const v = result.parts[part].vertices
      assert.ok(v.every(Number.isFinite))
      let moved = 0
      for (let j = 0; j < v.length; j += stride) {
        const dist = Math.hypot(...[0, 1, 2].map((k) => v[j + k] - before[part][j + k]))
        if (before[part][j + 1] < 0.364) assert.equal(dist, 0)
        if (dist > 0.00001) moved++
        assert.ok(dist < 0.006)
      }
      assert.ok(moved > 30, '检查 ' + result.parts[part].slot)
    }
  })
}

// 以人工标定的对称点簇模拟局部深度。两张测试图的所有纹理像素和正面坐标均可保持相同。
function reliefFixture({ relief = 0, angle = 0, contour = 0, tilt = false } = {}) {
  const { points, raw } = fixture()
  const at = (x, y, z) => ({
    x: (214 + 123 * x) / raw.width,
    y: (240 + 123 * y) / raw.height,
    z: (z * 123) / raw.width,
  })
  const pair = (a, b, x, y, z) => {
    points[a] = at(-x, y, z)
    points[b] = at(x, y, z)
  }
  pair(234, 454, 1.16, 0.24, 1.03)
  pair(172, 397, 0.84, 1.21, 0.915)
  pair(150, 379, 0.59 + contour, 1.56, 0.62)
  pair(176, 400, 0.33 + contour, 1.75, 0.4)
  pair(33, 263, 0.76, -0.033 - angle, 0.08)
  pair(133, 362, 0.23, 0.033 + angle, -0.01)
  pair(98, 327, 0.31, 0.72, -0.1)
  pair(118, 347, 0.72, 0.37, 0.03 - relief)
  pair(50, 280, 0.73, 0.47, 0.02 - relief)
  pair(205, 425, 0.64, 0.61, 0.04 - relief)
  pair(101, 330, 0.66, 0.71, 0.05 - relief)
  points[1] = at(0, 0.64, -0.5)
  points[6] = at(0, 0.15, -0.32 - relief)
  points[197] = at(0, 0.24, -0.39 - relief)
  points[195] = at(0, 0.33, -0.41 - relief)
  points[5] = at(0, 0.41, -0.45 - relief)
  points[13] = points[14] = at(0, 1.12, -0.09)
  points[152] = at(0, 1.81, 0.31)
  points[199] = at(0, 1.61, 0.11 - relief)
  points[200] = at(0, 1.51, 0.12 - relief)
  points[175] = at(0, 1.68, 0.16 - relief)
  // 避免未参与测试的占位点在鼻根堆积。
  for (let i = 0; i < 468; i++)
    if (points[i].x === 214 / raw.width && points[i].y === 240 / raw.height)
      points[i] = at(0, -0.7, -0.36)
  if (tilt) {
    for (const p of new Set(points)) p.z += 0.11 + 0.08 * p.x + 0.06 * p.y * raw.height / raw.width
  }
  return fitPortrait(points, raw)
}

test('消除整体深度偏移和轻微姿态的影响，保留局部起伏', () => {
  const a = reliefFixture({ relief: 0.04 }).shape
  const b = reliefFixture({ relief: 0.04, tilt: true }).shape
  for (const key of ['bridge', 'depth', 'cheek', 'lipDepth', 'chinDepth'])
    assert.ok(Math.abs(a[key] - b[key]) < 1e-8, key + ' 受整体姿态影响')
})

test('正面与纹理相同，局部深度仍会改变男女模型的侧脸和斜侧颊', () => {
  const a = reliefFixture()
  const b = reliefFixture({ relief: 0.095 })
  assert.deepEqual(a.texture.data, b.texture.data)
  for (const key of ['bridge', 'cheek', 'chinDepth'])
    assert.ok(b.shape[key] - a.shape[key] > 0.001, key + ' 的局部深度未响应')
  for (const mode of ['女模', '男模']) {
    const asset = mode === '男模' ? 'male' : 'female'
    const parts = JSON.parse(readFileSync('assets/figure/' + asset + '.json', 'utf8'))
    const figure = proportions(figureProfile({}, mode), {})
    const skin = (fit) =>
      applyPortrait(humanMesh(parts, [], figure, mode), fit, mode).parts[0].vertices
    const before = skin(a)
    const after = skin(b)
    const patches = [0, 0, 0, 0]
    for (let i = 0; i < before.length; i += stride) {
      assert.equal(before[i], after[i])
      assert.equal(before[i + 1], after[i + 1])
      const x = before[i],
        y = before[i + 1] + 0.5
      const dz = after[i + 2] - before[i + 2]
      assert.ok(Math.abs(dz) < 0.003)
      if (dz < 0.0006) continue
      if (Math.abs(x) < 0.006 && Math.abs(y - 0.92) < 0.007) patches[0]++
      if (Math.abs(x) < 0.01 && y < 0.879) patches[1]++
      if (Math.abs(x) > 0.018 && Math.abs(y - 0.909) < 0.01) patches[x < 0 ? 2 : 3]++
    }
    assert.ok(patches.every((n) => n > 2), mode + ' 鼻梁、颏尖和双颊网格 ' + patches)
  }
})

test('下颌和眼尾单独拟合，眼球、睫毛和上下睑同步且无突变', () => {
  const a = reliefFixture()
  const b = reliefFixture({ angle: 0.035, contour: 0.067 })
  assert.ok(b.shape.eyeSlope > 0.0007)
  assert.ok(b.shape.chinWidth > 0.05)
  const parts = JSON.parse(readFileSync('assets/figure/female.json', 'utf8'))
  const figure = proportions(figureProfile({}, '女模'), {})
  const model = (fit) => applyPortrait(humanMesh(parts, [], figure, '女模'), fit, '女模').parts
  const before = model(a),
    after = model(b)
  for (const part of [0, 1, 3]) {
    const v = before[part].vertices,
      w = after[part].vertices
    let raised = 0,
      lowered = 0,
      widened = 0
    for (let i = 0; i < v.length; i += stride) {
      const side = Math.abs(v[i]),
        y = v[i + 1] + 0.5
      const dy = w[i + 1] - v[i + 1]
      if (Math.abs(y - 0.93) < 0.007) {
        assert.ok(Math.abs(dy) < 0.0012)
        if (side > 0.023 && dy > 0.00015) raised++
        if (side < 0.014 && dy < -0.00015) lowered++
      }
      if (y < 0.883 && Math.abs(w[i]) > side + 0.0004) widened++
    }
    assert.ok(raised && lowered, before[part].slot + '眼尾与眼角未同步')
    if (part === 0) assert.ok(widened > 4)
  }
})
