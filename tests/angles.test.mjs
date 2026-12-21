import test from 'node:test'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
import { pixelOffsets } from '../src/film.ts'
import { captureRequest, guideUri } from '../src/angles.ts'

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

const body = { width: 640, height: 960, rgba: new Uint8Array(640 * 960 * 4).fill(170) }
const head = { width: 512, height: 512, rgba: new Uint8Array(512 * 512 * 4).fill(192) }

test('手选预设按主图、高清近景的次序拍摄，本人和背面始终只拍主图', () => {
  const calls = []
  const capture = (target) => {
    calls.push(target)
    return target === 'body' ? body : head
  }
  const styled = JSON.parse(captureRequest(capture, { yaw: 90, styled: true }))
  assert.deepEqual(calls, ['body', 'head'])
  assert.equal(styled.styled, true)
  assert.equal(styled.personal, undefined)
  assert.equal(styled.guide, guideUri(body))
  assert.equal(styled.headGuide, guideUri(head))
  for (const fields of [{ yaw: 0, personal: true }, { yaw: 106 }, { yaw: 180 }, { yaw: 254 }]) {
    calls.length = 0
    const result = JSON.parse(captureRequest(capture, fields))
    assert.deepEqual(calls, ['body'])
    assert.deepEqual(result, { ...fields, guide: styled.guide })
  }
})

test('近景不可用、尺寸不符或 UTF-8 请求过大时保留主图；主图失败仍报错', () => {
  const frame = (target) => (target === 'body' ? body : head)
  const expected = guideUri(body)
  const fields = { yaw: 255 }
  const both = captureRequest(frame, fields)
  assert.ok(JSON.parse(both).headGuide)
  const padding = '织'.repeat(Math.ceil((3_600_000 - Buffer.byteLength(both)) / 3))
  const single = captureRequest(frame, { ...fields, padding })
  assert.ok(Buffer.byteLength(single) <= 3_600_000)
  assert.equal(JSON.parse(single).headGuide, undefined)
  assert.equal(JSON.parse(single).guide, expected)
  for (const unavailable of [
    () => undefined,
    () => body,
    () => ({ ...head, rgba: new Uint8Array(head.rgba.length) }),
    () => {
      throw Error('无法创建视角参考图')
    },
  ]) {
    const capture = (target) => (target === 'body' ? body : unavailable())
    assert.deepEqual(JSON.parse(captureRequest(capture, fields)), { ...fields, guide: expected })
  }
  assert.throws(() => captureRequest(() => undefined, fields), /视角读取失败/)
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
