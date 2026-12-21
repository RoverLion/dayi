import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { goods } from '../src/engine.ts'
import { figureProfile } from '../src/human.ts'
import { proportions } from '../src/tailor.ts'
import {
  cachedPhoto,
  clearStudioPhotos,
  discardPhoto,
  keepPhoto,
  sceneKey,
} from '../src/studioCache.ts'

const shape = proportions(figureProfile({}, '女模'), {})
const picture = (id) => ({ id, url: 'local-' + id, title: '本机 AI · 0°', seconds: 12 })
afterEach(() => clearStudioPhotos())

test('同一套穿搭忽略穿衣顺序、价格和非尺寸偏好，不改变原单品顺序', () => {
  const look = Object.freeze([goods[8], goods[15]])
  const key = sceneKey('女模', shape, look)
  const other = proportions(figureProfile({ 风格: '复古' }, '女模'), {})
  const restored = [{ ...goods[15], price: 1, owned: true }, { ...goods[8] }]
  assert.equal(sceneKey('女模', other, restored), key)
  keepPhoto(key, picture('dress'))
  assert.equal(cachedPhoto(sceneKey('女模', other, restored)).id, 'dress')
})

test('人物、实际体型截面和服装属性变化均隔离成图', () => {
  const dress = goods[15]
  const key = sceneKey('女模', shape, [dress])
  assert.notEqual(sceneKey('男模', shape, [dress]), key)
  assert.notEqual(sceneKey('女模', shape, [dress, goods[8]]), key)
  for (const field of ['height', 'sh', 'ch', 'cd', 'wa', 'wd', 'hip', 'hd', 'crotch']) {
    const next = { ...shape, [field]: shape[field] + 0.002 }
    assert.notEqual(sceneKey('女模', next, [dress]), key, field)
  }
  const changes = {
    slot: '外套',
    id: 'other',
    asset: 14,
    name: '无袖长裙',
    color: '白',
    fabric: '丝',
    pattern: '无袖长裙',
    cut: '通用',
    size: 'XL',
  }
  for (const [field, value] of Object.entries(changes)) {
    assert.notEqual(sceneKey('女模', shape, [{ ...dress, [field]: value }]), key, field)
  }
})

test('本机照片同一对象复用，更新后隔离，成图键不含照片数据', () => {
  const piece = { ...goods[15], id: 'mine', photo: 'data:image/png;base64,cHJpdmF0ZQ==' }
  const key = sceneKey('女模', shape, [piece])
  assert.equal(sceneKey('女模', shape, [piece]), key)
  assert.ok(!key.includes(piece.photo))
  const changed = { ...piece, photo: 'data:image/png;base64,dXBkYXRlZA==' }
  assert.notEqual(sceneKey('女模', shape, [changed]), key)
})

test('最多保留 24 张，命中和重新生成都刷新最近使用顺序', () => {
  for (let i = 0; i < 24; i++) keepPhoto(String(i), picture(String(i)))
  assert.equal(cachedPhoto('0').id, '0')
  keepPhoto('1', picture('new'))
  keepPhoto('24', picture('24'))
  assert.equal(cachedPhoto('2'), undefined)
  assert.equal(cachedPhoto('0').id, '0')
  assert.deepEqual(cachedPhoto('1'), { ...picture('new'), cached: true })
  for (let i = 3; i <= 24; i++) assert.equal(cachedPhoto(String(i)).id, String(i))
})

test('成片一小时到期，查看不续期，成功覆盖后按新时间计时', (t) => {
  let clock = 1000
  t.mock.method(Date, 'now', () => clock)
  keepPhoto('a', picture('a'))
  keepPhoto('b', picture('b'))
  clock += 60 * 60 * 1000 - 1
  assert.equal(cachedPhoto('a').id, 'a')
  keepPhoto('b', picture('new'))
  clock++
  assert.equal(cachedPhoto('a'), undefined)
  assert.equal(cachedPhoto('b').id, 'new')
  clock += 60 * 60 * 1000 - 1
  assert.equal(cachedPhoto('b'), undefined)
})

test('损坏成片单独丢弃，清空本机资料后所有机位均失效', () => {
  for (const key of ['front', 'side', 'upper']) keepPhoto(key, picture(key))
  discardPhoto('side')
  assert.equal(cachedPhoto('side'), undefined)
  assert.equal(cachedPhoto('front').id, 'front')
  clearStudioPhotos()
  assert.equal(cachedPhoto('front'), undefined)
  assert.equal(cachedPhoto('upper'), undefined)
})
