import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { goods } from '../src/engine.ts'
import { applyHairStyle } from '../src/hairStyle.ts'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { shoulderHair } from '../src/shoulderHair.ts'
import { refineSurface } from '../src/surface.ts'
import { proportions, tailor, vertexFloats as stride } from '../src/tailor.ts'

const figure = proportions(figureProfile({}, '女模'), {})
const raw = JSON.parse(readFileSync('assets/figure/female.json', 'utf8'))
const model = humanMesh(raw, [], figure, '女模')

test('只有女模原发型添加肩前发束，重复组装、换发型或切换模型均不残留', () => {
  const dressed = shoulderHair(model.parts)
  assert.equal(dressed.length, model.parts.length + 1)
  assert.equal(shoulderHair(dressed), dressed)
  assert.equal(dressed.at(-1).material, 'hair')
  for (const style of ['低马尾', '齐肩短发', '盘发']) {
    const { parts } = applyHairStyle(model, style, '女模')
    assert.equal(shoulderHair(parts), parts)
  }
  const male = [{ ...model.parts[4], shortHair: true }]
  const clay = [{ ...model.parts[4], material: 'clay' }]
  for (const parts of [male, clay, []]) assert.equal(shoulderHair(parts), parts)
})

test('肩前碎发与主束共用原顶点预算，贴图接缝藏在发束背面', () => {
  const { vertices, backSeams } = shoulderHair(model.parts).at(-1)
  const count = vertices.length / stride
  assert.ok(count <= 8085)
  const rings = new Set()
  for (let i = 0; i < backSeams.length; i++) {
    // 每个截面从重复的缝点开始。跳过第一点以免求平均时重复计权。
    const seam = backSeams[i]
    const end = i + 1 < backSeams.length ? backSeams[i + 1] - 1 : count
    rings.add(end - seam)
    let z = 0
    for (let j = seam; j < end; j++) z += vertices[j * stride + 2]
    assert.ok(vertices[seam * stride + 2] < z / (end - seam))
  }
  assert.ok(rings.size > 1)
})

test('发根藏在耳后，长发自然落到画面左侧，厚外套将肩前发束托起', () => {
  function drape(asset) {
    const top = tailor(figure, goods.find((g) => g.asset === asset))
    const locks = shoulderHair([...model.parts, top]).at(-1)
    const { vertices, indices } = refineSurface(stand(locks, figure))
    assert.ok(vertices.every(Number.isFinite))
    assert.ok(indices.every((id) => id < vertices.length / stride))
    let root = 0, tips = 0, chest = 0, depth = 0
    for (let i = 0; i < vertices.length; i += stride) {
      const x = vertices[i], h = vertices[i + 1] + 0.5, z = vertices[i + 2]
      assert.ok(x < -0.02)
      if (h > 0.9 && z < -0.01) root++
      if (h < 0.71 && x < -0.06 && vertices[i + 12] > 0.47) tips++
      if (h > 0.72 && h < 0.76) {
        assert.ok(z > 0.04)
        depth += z
        chest++
      }
    }
    assert.ok(root > 100 && tips > 100 && chest > 100)
    return depth / chest
  }
  const thin = drape(3)
  const coat = drape(12)
  assert.ok(coat > thin + 0.025)
  assert.equal(drape(3), thin)
})
