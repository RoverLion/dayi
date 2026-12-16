import test from 'node:test'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
import { pixelOffsets } from '../src/film.ts'
import { guideUri } from '../src/angles.ts'

test('视角参考图翻转像素行并保留原始帧，空图不上传', () => {
  const rgba = Uint8Array.of(5, 6, 7, 255, 1, 2, 3, 255)
  const data = guideUri({ rgba, width: 1, height: 2 })
  assert.deepEqual(
    Array.from(decode(Buffer.from(data.split(',')[1], 'base64')).data),
    [1, 2, 3, 255, 5, 6, 7, 255],
  )
  assert.equal(rgba[0], 5)
  assert.throws(() => guideUri({ rgba: new Uint8Array(4), width: 1, height: 1 }))
})

test('静止时四个采样位置分布在单像素内，汇合后不漂移', () => {
  assert.equal(new Set(pixelOffsets.map((p) => p.join(','))).size, 4)
  for (const axis of [0, 1]) {
    assert.ok(pixelOffsets.every((p) => Math.abs(p[axis]) < 0.5))
    assert.equal(
      pixelOffsets.reduce((sum, p) => sum + p[axis], 0),
      0,
    )
  }
})
