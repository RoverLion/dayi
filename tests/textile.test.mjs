import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode } from 'fast-png'
import { goods } from '../src/engine.ts'
import { combineClouds, knitRelief, woolCloud } from '../src/nap.ts'
import { fabricMode, packWeaves } from '../src/textile.ts'
import { proportions, tailor, vertexFloats as stride } from '../src/tailor.ts'
import { stand } from '../src/pose.ts'
import { measureCloth } from '../src/fitting.ts'
import { figureProfile } from '../src/human.ts'
import { project, studioLens } from '../src/splats.ts'

test('四种织样打包后保留两个方向的纱线坡度和独立明暗，远景平均亮度接近中性', () => {
  const { data, width, height, channels } = decode(readFileSync('assets/figure/weaves.png'))
  const raw = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < data.length; i += channels, j += 4) {
    raw[j] = data[i]
    raw[j + 1] = data[i + 1]
    raw[j + 2] = data[i + 2]
    raw[j + 3] = 255
  }
  const tile = packWeaves({ width, height, data: raw })
  assert.equal(tile.width, 1024)
  assert.equal(tile.height, 1024)
  for (const left of [0, 512])
    for (const top of [0, 512]) {
      const energy = [0, 0, 0]
      let avg = 0
      for (let y = top; y < top + 512; y += 2)
        for (let x = left; x < left + 512; x += 2) {
          const k = 4 * (y * 1024 + x)
          for (let c = 0; c < 3; c++)
            energy[c] += Math.abs(tile.data[k + c] - (c === 2 ? 163 : 128))
          avg += tile.data[k + 2]
        }
      assert.ok(energy.every((n) => n > 65536 * 4))
      assert.ok(Math.abs(avg / 65536 - 163) < 3)
    }
  assert.throws(() => packWeaves({ width: 33, height: 33, data: raw }))
})

const figure = proportions(figureProfile({}, '女模'), {})
function dress(id, overrides = {}) {
  const raw = decode(readFileSync('assets/c' + id + '.png'))
  return tailor(figure, { ...goods[id], ...overrides }, measureCloth(raw))
}
test('样例机织、针织和皮面使用不同材质，上传图片绝不启用纯色样例替换', () => {
  assert.deepEqual(
    [0, 2, 5, 4, 15, 8, 1].map((i) => fabricMode(goods[i])),
    [1, 2, 4, 6, 7, 0, 5],
  )
  for (const id of [0, 1, 2, 4, 5, 8, 12, 15]) {
    const m = dress(id, { photo: 'local' })
    assert.ok(![1, 2].includes(fabricMode(m.garment)))
    assert.equal(knitRelief(m), m)
    assert.equal(woolCloud(m), undefined)
  }
})

test('麻花高度随经线改变，毛绒和发丝共享深度排序，拖动恢复细节后采样稳定', () => {
  const raw = dress(0),
    original = raw.vertices.slice(),
    m = knitRelief(raw)
  assert.deepEqual(original, raw.vertices)
  assert.notDeepEqual(m.vertices, original)
  for (let j = 0, i = 0; j < m.vertices.length; j += stride, i += 3) {
    const distance = Math.hypot(...[0, 1, 2].map((d) => m.vertices[j + d] - original[j + d]))
    assert.ok(distance < 0.0016)
    if (m.clothUV[i + 2] > 1) assert.equal(distance, 0)
  }
  const posed = stand(m, figure)
  const pile = woolCloud(posed)
  assert.deepEqual(pile, woolCloud(posed))
  assert.ok(pile.count > 5000 && pile.count <= 9600)
  assert.equal(pile.pts.length, 13 * pile.count)
  assert.equal(combineClouds(undefined, pile), pile)
  const whole = combineClouds(pile, woolCloud(stand(dress(2), figure)))
  const points = project(whole, 0.31, 0.05, true, studioLens, 0.21)
  assert.ok(points.every(Number.isFinite))
  for (let j = 19; j < points.length; j += 10) assert.ok(points[j] >= points[j - 10])
})
test('风衣新增的腰带、翻领和扣子位于袖片前，裤脚内缝在站姿下闭合', () => {
  const coat = dress(12)
  const front = coat.sleeveOffset / stride
  assert.ok(coat.indices.every((k) => k < coat.vertices.length / stride))
  assert.equal(
    coat.clothUV.slice(0, front * 3).filter((x, i) => i % 3 === 2 && x === 4).length,
    6 * 25 * 6,
  )
  assert.ok(coat.clothUV.slice(front * 3).every((x, i) => i % 3 !== 2 || x === 1))
  const pants = stand(dress(4), figure)
  const v = pants.vertices
  for (let j = 0; j < v.length; j += stride * 53) {
    if (v[j + 1] > -0.13) continue
    const gap = Math.hypot(...[0, 1, 2].map((d) => v[j + d] - v[j + 52 * stride + d]))
    assert.ok(gap < 0.00001, '裤管内侧缝隙 ' + gap)
  }
})
