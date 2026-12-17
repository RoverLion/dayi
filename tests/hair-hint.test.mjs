import assert from 'node:assert/strict'
import test from 'node:test'
import { inferHairStyle } from '../service/face.mjs'

// 仅合成头发掩码和必要的坐标，不依赖用户照片或预先下载的权重。
function suggest(style, { tilt = 0, height = 400, flip = 1 } = {}) {
  const width = 360
  const scale = 150
  const dx = Math.cos(tilt) * scale
  const dy = Math.sin(tilt) * scale
  const mark = (x, y) => ({
    x: (180 + x * dx - y * dy) / width,
    y: (180 + x * dy + y * dx) / height,
  })
  const points = Array(478)
  points[234] = mark(-0.5, 0)
  points[454] = mark(0.5, 0)
  points[152] = mark(0, 0.7)
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (flip * ((x - 180) * dx + (y - 180) * dy)) / (scale * scale)
      const v = (-(x - 180) * dy + (y - 180) * dx) / (scale * scale)
      const side = Math.abs(u) > 0.47 && Math.abs(u) < 0.67
      const temple = side && v > -0.55 && v < 0
      const curtain = side && v >= 0 && (style === 'long' || (style === 'short' && v < 0.22))
      const tail = style === 'tied' && u > 0.48 && u < 0.86 && v > 0.34 && v < 0.71
      const lock = typeof style === 'function' && style(u, v)
      if (temple || curtain || tail || lock || style === 'occluded') mask[y * width + x] = 1
    }
  }
  return inferHairStyle(mask, width, height, points)
}

test('耳侧发量延续到颈部时建议披发，齐耳结束时建议短发', () => {
  assert.equal(suggest('long', { tilt: 0.21 }), 'long')
  assert.equal(suggest('short', { tilt: -0.2 }), 'short')
})

test('耳后单侧发束只建议束发，镜像后结论一致', () => {
  assert.equal(suggest('tied'), 'tied')
  assert.equal(suggest('tied', { flip: -1, tilt: 0.2 }), 'tied')
})

test('鬓角遮耳的侧束须一边延续、另一边收窄，且能看清颈部', () => {
  // 一侧从细鬓角延伸为发束，另一侧从宽鬓角收成细缕。
  const swept = (u, v) => {
    const breadth = u > 0 ? (v < 0.27 ? 0.055 : 0.08) : v < 0.27 ? 0.11 : 0.04
    return v >= 0 && v < 0.6 && Math.abs(u) > 0.5 && Math.abs(u) < 0.5 + breadth
  }
  assert.equal(suggest(swept), 'tied')
  assert.equal(suggest(swept, { flip: -1, tilt: -0.19 }), 'tied')
  assert.equal(suggest(swept, { height: 290 }), undefined)
  assert.equal(suggest((u, v) => swept(Math.abs(u), v)), undefined)
  assert.equal(suggest((u, v) => swept(u, v) || (v >= 0.6 && u > 0.48 && u < 0.64)), undefined)
})

test('耳侧空白、遮挡、颈部裁切或缺失关键点时交由用户手选', () => {
  assert.equal(suggest('ambiguous'), undefined)
  assert.equal(suggest('occluded'), undefined)
  assert.equal(suggest('long', { height: 290 }), undefined)
  assert.equal(suggest('short', { height: 290 }), undefined)
  assert.equal(inferHairStyle(new Uint8Array(100), 10, 10, []), undefined)
})
