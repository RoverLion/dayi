import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode } from 'fast-png'
import { goods, marketLook } from '../src/engine.ts'
import { segment, shapeDistance } from '../src/vision.ts'
import {
  dress,
  garmentFit,
  measureCloth,
  patterns,
  patternOf,
  recognizeCut,
} from '../src/fitting.ts'
import { proportions, tailor, whiteModel, vertexFloats } from '../src/tailor.ts'
import { humanMesh, wearing, figureProfile } from '../src/human.ts'
import { shirt } from './shirt.mjs'

const base = proportions({}, {})
test('手填值优先于扫描，未填部位仍能按轮廓修正', () => {
  const profile = figureProfile({ 胸围: '133', 腰围: '116' }, '女模')
  const scanned = proportions(profile, {
    front: Array(100).fill({ width: 0.15 }),
    side: Array(100).fill({ width: 0.13 }),
  })
  const clean = proportions(profile, {})
  assert.equal(clean.ch, scanned.ch)
  assert.equal(clean.wd, scanned.wd)
  assert.notEqual(clean.hip, scanned.hip)
  assert.ok(Math.abs(scanned.fit.chest - 133) < 0.001 && Math.abs(scanned.fit.waist - 116) < 0.001)
})
test('同款同码参考固定，体型改变影响衣身松量、袖长和裤脚高度', () => {
  const fit = (data) => proportions(figureProfile(data, '女模'), {})
  const slim = fit({ 胸围: '74', 腰围: '59', 肩宽: '34', 臀围: '84', 内侧腿长: '73' })
  const full = fit({ 胸围: '113', 腰围: '98', 肩宽: '44', 臀围: '115', 内侧腿长: '85' })
  const top = goods[0]
  const a = garmentFit(slim, top),
    b = garmentFit(full, top)
  assert.deepEqual(a.reference, b.reference)
  assert.ok(a.ease.chest > 0 && b.ease.chest < 0)
  assert.ok(garmentFit(full, { ...top, size: 'XL' }).ease.chest > b.ease.chest)
  const garment = (f, id) => tailor(f, goods[id])
  const bridge = (f) => {
    const m = garment(f, 0)
    let radius = 0
    for (let i = 0; i < m.sleeveOffset; i += vertexFloats)
      if (Math.abs(m.clothUV[(3 * i) / vertexFloats + 1] - 0.734) < 0.001)
        radius = Math.max(radius, m.vertices[i])
    return radius - f.ch
  }
  assert.ok(bridge(slim) > bridge(full) + 0.006)
  const min = (mesh, start = 0) => {
    let y = Infinity
    for (let i = start; i < mesh.vertices.length; i += vertexFloats)
      y = Math.min(y, mesh.vertices[i + 1])
    return y
  }
  assert.ok(min(garment(slim, 4)) < min(garment(full, 4)) - 0.01)
  const short = garment(fit({ 身高: '156' }), 0),
    tall = garment(fit({ 身高: '186' }), 0)
  assert.ok(min(short, short.sleeveOffset) < min(tall, tall.sleeveOffset) - 0.01)
  for (const body of [slim, full])
    for (const id of [0, 1, 4, 6, 12, 14, 15])
      assert.ok(garment(body, id).vertices.every(Number.isFinite))
})
const shape = (mesh) => {
  const xyz = [[], [], []]
  for (let i = 0; i < mesh.vertices.length; i += vertexFloats) {
    xyz.forEach((a, n) => a.push(mesh.vertices[i + n]))
  }
  return xyz.map((a) => [Math.min(...a), Math.max(...a)])
}
test('替换同部位保留其余单品，连衣裙和上下装双向互斥', () => {
  const start = [...marketLook(0), goods[10], goods[12]]
  const changed = dress(start, goods[3])
  assert.deepEqual(changed, [goods[4], goods[8], goods[10], goods[12], goods[3]])
  const one = dress(changed, goods[14])
  assert.deepEqual(one, [goods[8], goods[10], goods[12], goods[14]])
  for (const g of [goods[0], goods[4]])
    assert.deepEqual(dress(one, g), [goods[8], goods[10], goods[12], g])
  assert.equal(dress(one, { ...goods[2], laundry: true }), one)
  assert.equal(dress(changed, goods[3]).length, 5)
})
test('白模和六个部位的全部版型生成有厚度的可索引三角网格', () => {
  const models = [whiteModel(base)]
  for (const [slot, variants] of Object.entries(patterns)) {
    const g = goods.find((g) => g.slot === slot)
    for (const pattern of variants) models.push(tailor(base, { ...g, pattern }))
  }
  for (const m of models) {
    assert.ok(m.vertices.every(Number.isFinite))
    assert.equal(m.vertices.length % vertexFloats, 0)
    assert.equal(m.indices.length % 3, 0)
    assert.ok(m.indices.length > 150)
    assert.ok(m.indices.every((i) => i < m.vertices.length / vertexFloats))
    const [x, y, z] = shape(m)
    assert.ok(x[1] - x[0] > 0.06 && y[1] - y[0] > 0.04 && z[1] - z[0] > 0.035, m.slot)
  }
})
test('体型修改会同步改变白模和衣服的空间坐标，正面扫描调整轮廓', () => {
  const wide = proportions({ 肩宽: '47', 胸围: '110' }, {})
  const scanned = proportions({}, { front: Array(100).fill({ width: 0.27, rgb: [0, 0, 0] }) })
  assert.ok(scanned.ch > base.ch)
  assert.ok(shape(whiteModel(wide))[0][1] > shape(whiteModel(base))[0][1])
  assert.ok(shape(tailor(wide, goods[2]))[0][1] > shape(tailor(base, goods[2]))[0][1])
  const short = tailor(base, { ...goods[2], pattern: '短袖' })
  // 只测衣身外侧的袖口，短袖上衣的最低点在下摆。
  const cuff = ({ vertices }) => {
    let bottom = Infinity
    for (let i = 0; i < vertices.length; i += vertexFloats)
      if (vertices[i] > 0.145) bottom = Math.min(bottom, vertices[i + 1])
    assert.ok(Number.isFinite(bottom))
    return bottom
  }
  assert.ok(cuff(short) - cuff(tailor(base, goods[2])) > 0.15)
})
test('十六张内置平铺图经抠图匹配部位及版型，识别横条纹', () => {
  const refs = JSON.parse(readFileSync('src/features.json'))
  for (let id = 0; id < 16; id++) {
    const raw = decode(readFileSync('assets/p' + id + '.png'))
    const data = Uint8Array.from({ length: raw.width * raw.height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : raw.data[Math.floor(i / 4) * raw.channels + (i % 4)],
    )
    const { img, shape } = segment({ ...raw, data }, 24)
    const best = refs
      .map((r, i) => ({ i, d: shapeDistance(r, shape) }))
      .sort((a, b) => a.d - b.d)[0]
    const ref = goods[best.i]
    assert.equal(ref.slot, goods[id].slot)
    assert.equal(recognizeCut(ref.slot, ref.name, img), patternOf(goods[id]), goods[id].name)
    assert.equal(measureCloth(img).striped, id === 3)
  }
})
test('库外图片使用实际抠图纹理，背面不复制前胸图案', () => {
  const raw = decode(shirt().buffer)
  const { img } = segment(raw, 24)
  const c = measureCloth(img)
  assert.equal(recognizeCut('上衣', '未知', img), '短袖')
  assert.equal(c.striped, false)
  const mesh = tailor(base, goods[3], c)
  assert.equal(mesh.texture, img)
  let textured = 0
  for (let i = 0; i < mesh.vertices.length; i += vertexFloats) {
    const weight = mesh.vertices[i + 11]
    if (mesh.vertices[i + 2] < -0.056) assert.equal(weight, 0)
    if (weight > 0.9) textured++
  }
  assert.ok(textured > 200)
})

function modelFor(mode, profile = {}) {
  const data = JSON.parse(
    readFileSync('assets/figure/' + (mode === '男模' ? 'male' : 'female') + '.json'),
  )
  const figure = proportions(figureProfile(profile, mode), {})
  return humanMesh(mode === '白模' ? data.slice(0, 2) : data, [], figure, mode)
}
test('男女模特的身体、眼睛、眉睫和发型网格都可渲染，宽肩会同步调整手臂间距', () => {
  for (const mode of ['女模', '男模']) {
    const person = modelFor(mode)
    assert.deepEqual(
      person.parts.map((m) => m.slot),
      ['人体', '眼睛', '眉毛', '睫毛', '头发'],
    )
    for (const m of person.parts) {
      assert.ok(m.vertices.every(Number.isFinite))
      assert.equal(m.vertices.length % vertexFloats, 0)
      assert.ok(m.indices.length > 99 && m.indices.length % 3 === 0)
      assert.ok(m.indices.every((i) => i < m.vertices.length / vertexFloats))
    }
    assert.ok(person.parts[0].indices.length > 30000)
    assert.ok(shape(modelFor(mode, { 肩宽: '51' }).parts[0])[0][1] > shape(person.parts[0])[0][1])
  }
  assert.equal(figureProfile({ 身高: '181' }, '男模').身高, '181')
  assert.deepEqual(
    modelFor('白模').parts.map((m) => m.material),
    ['clay', 'clay'],
  )
})
test('单件、连衣裙和外套按部位保留基础着装，换装不会永久切掉身体网格', () => {
  const human = modelFor('女模')
  const body = human.parts[0]
  const original = body.indices.slice()
  const shortSleeve = wearing(human, [])[0].indices
  assert.ok(shortSleeve.length < original.length)
  const slots = (...look) =>
    wearing(human, look)
      .slice(human.parts.length)
      .map((m) => m.slot)
  assert.deepEqual(slots(), ['上衣', '下装'])
  assert.deepEqual(slots(goods[10]), ['上衣', '下装'])
  assert.deepEqual(slots(goods[0]), ['下装'])
  assert.deepEqual(slots(goods[4]), ['上衣'])
  assert.deepEqual(slots(goods[14]), [])
  assert.ok(wearing(human, [goods[0], goods[4], goods[8]])[0].indices.length < shortSleeve.length)
  assert.deepEqual(wearing(human, [])[0].indices, shortSleeve)
  assert.deepEqual(wearing(human, [{ ...goods[0], pattern: '无袖' }])[0].indices, original)
  assert.deepEqual(body.indices, original)
})

test('叠穿外套时收起内搭衣袖，脱下外套后恢复原有版型', () => {
  const dress = { ...goods[14], pattern: '短袖长裙' }
  const full = tailor(base, dress)
  const inner = tailor(base, dress, undefined, true)
  assert.ok(inner.indices.length < full.indices.length)
  assert.ok(inner.vertices.every((v, i) => v === full.vertices[i]))
  assert.equal(tailor(base, dress).indices.length, full.indices.length)
  const coat = goods.find((g) => g.slot === '外套')
  assert.equal(
    tailor(base, coat, undefined, true).indices.length,
    tailor(base, coat).indices.length,
  )
})
