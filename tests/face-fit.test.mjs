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
