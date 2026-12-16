import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clayModel, figureProfile, humanMesh, isClay, isMale, wearing } from '../src/human.ts'
import { proportions, vertexFloats } from '../src/tailor.ts'
import { goods } from '../src/engine.ts'

for (const mode of ['女模', '男模']) {
  test(mode + '切换白模沿用原骨架与围度，白模仍能穿衣', () => {
    const white = clayModel(mode)
    assert.ok(isClay(white) && !isClay(mode))
    assert.equal(isMale(white), mode === '男模')
    assert.equal(clayModel(white), white)
    const profile = { 腰围: '74' }
    const figure = proportions(figureProfile(profile, mode), {})
    const clay = proportions(figureProfile(profile, white), {})
    assert.equal(clay.male, figure.male)
    assert.equal(clay.height, figure.height)
    assert.deepEqual(clay.fit, figure.fit)
    const filename = isMale(white) ? 'male' : 'female'
    const data = JSON.parse(readFileSync('assets/figure/' + filename + '.json', 'utf8')).slice(0, 2)
    const model = humanMesh(data, [], clay, white)
    const real = humanMesh(data, [], figure, mode)
    const v = model.parts[0].vertices
    const body = real.parts[0].vertices
    assert.ok(model.parts.every((part) => part.material === 'clay' && !part.texture))
    assert.equal(body.length, v.length)
    for (let j = 0; j < v.length; j += vertexFloats) {
      for (let axis = 0; axis < 3; axis++) assert.equal(v[j + axis], body[j + axis])
    }
    assert.ok(wearing(model, []).includes(model.under[0]))
    assert.ok(!wearing(model, [goods[3]]).includes(model.under[0]))
  })
}
