import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode } from 'fast-png'
import jpeg from 'jpeg-js'
import { bagBody, matchSample, shoeColors } from '../src/accessory.ts'
import { goods } from '../src/engine.ts'
import { patternOf, recognizeCut } from '../src/fitting.ts'
import { nearest, segment, shapeDistance } from '../src/vision.ts'

const refs = JSON.parse(readFileSync('src/features.json'))

function sample(id, compress = false, threshold = 24) {
  const raw = decode(readFileSync('assets/p' + id + '.png'))
  const data = Uint8Array.from({ length: raw.width * raw.height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : raw.data[Math.floor(i / 4) * raw.channels + (i % 4)],
  )
  // 模拟相册导入在本机进行 JPEG 压缩后再抠图。
  const input = { width: raw.width, height: raw.height, data }
  const img = compress ? jpeg.decode(jpeg.encode(input, 86).data, { useTArray: true }) : input
  return segment(img, threshold)
}

test('鞋包按轮廓区分，主色避开提手中的白底、鞋底和高光', () => {
  for (const id of [8, 9, 10, 11]) {
    for (const compress of [false, true]) {
      const { img, shape } = sample(id, compress)
      const { ref, color, uncertain } = matchSample(img, shape, refs)
      assert.equal(ref.slot, goods[id].slot)
      assert.equal(recognizeCut(ref.slot, ref.name, img), patternOf(goods[id]))
      assert.equal(color, goods[id].color)
      assert.equal(uncertain, false)
      if (ref.slot === '包袋') {
        const { start, tone } = bagBody(img)
        assert.ok(start > 0.39 && start < 0.45)
        assert.ok(tone[0] > 2 * tone[2])
      }
    }
  }
})

test('白底跑鞋保留交叉鞋带和深色外底，纯色运动鞋不虚构鞋带', () => {
  const { img } = sample(9, true, 12)
  const tone = shoeColors(img, true)
  assert.ok(tone.laces?.every((v) => v > 205))
  assert.ok(tone.outsole.every((v) => v < 100) && tone.midsole.every((v) => v > 184))
  assert.equal(shoeColors(img, false).laces, undefined)
  for (let i = 0; i < img.data.length; i += 4) img.data.set([163, 43, 36], i)
  assert.equal(shoeColors(img, true).laces, undefined)
})

test('低帮鞋变白、运动鞋变黑不应互换版型', () => {
  for (const [id, value, color] of [[8, 218, '白'], [9, 26, '黑']]) {
    const { img, shape } = sample(id)
    const tone = [value, value, value]
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3]) img.data.set(tone, i)
    const result = matchSample(img, { ...shape, tone }, refs)
    assert.equal(patternOf(result.ref), patternOf(goods[id]))
    assert.equal(result.color, color)
  }
})

test('透明提手间隙和白底封闭区域都能定位包口，保留亮色包身', () => {
  for (const [alpha, rgb] of [[0, [250, 249, 250]], [255, [245, 35, 60]]]) {
    const data = new Uint8Array(80 * 100 * 4)
    for (let y = 0; y < 100; y++)
      for (let x = 0; x < 80; x++) {
        const body = y >= 34 || x === 15 || x === 65
        data.set(body ? [...rgb, 255] : [255, 255, 255, alpha], (y * 80 + x) * 4)
      }
    const result = bagBody({ data, width: 80, height: 100 })
    assert.equal(result.start, 0.34)
    assert.deepEqual(result.tone, rgb)
  }
})

test('衣裤与裙装保持原有品类、颜色、置信度判定', () => {
  for (const [id, item] of goods.slice(0, refs.length).entries()) {
    if (item.slot === '鞋履' || item.slot === '包袋') continue
    const { img, shape } = sample(id)
    const best = refs.map((r, i) => ({ i, d: shapeDistance(r, shape) })).sort((a, b) => a.d - b.d)[0]
    const result = matchSample(img, shape, refs)
    assert.equal(result.ref, goods[best.i])
    assert.equal(result.color, nearest(shape.tone))
    assert.equal(result.uncertain, best.d > 1.35)
  }
})
