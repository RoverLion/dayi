import test from 'node:test'
import assert from 'node:assert/strict'
import { hairCloud } from '../src/fibers.ts'
import { project } from '../src/splats.ts'
import { stand } from '../src/pose.ts'
import { goods } from '../src/engine.ts'
import { tailor, proportions, vertexFloats } from '../src/tailor.ts'

test('高斯发束沿切线分布，视角变化后保留有效椭圆，并按相机深度从远到近排列', () => {
  for (const male of [true, false]) {
    const cloud = hairCloud(male)
    assert.ok(cloud.count > 1000 && cloud.count < 10000)
    assert.deepEqual(cloud.pts, hairCloud(male).pts)
    for (const angle of [0, Math.PI * 0.5, Math.PI, 1.76 * Math.PI]) {
      const frame = project(cloud, angle, 0.23, true)
      assert.equal(frame.length, 10 * cloud.count)
      assert.ok(frame.every(Number.isFinite))
      let elongated = 0
      for (let k = 0; k < frame.length; k += 10) {
        const a = frame[k + 2],
          b = frame[k + 3],
          c = frame[k + 4]
        assert.ok(a > 0 && c > 0 && a * c > b * b)
        assert.ok(frame[k + 8] > 0 && frame[k + 8] <= 1)
        if (k) assert.ok(frame[k + 9] >= frame[k - 1])
        if ((a + c) ** 2 > 20 * (a * c - b * b)) elongated++
      }
      assert.ok(elongated > cloud.count * 0.3)
    }
  }
})
test('站姿变换覆盖各部位，旋转重绘不会叠加姿势或污染衣服缓存', () => {
  const f = proportions({ 肩宽: '41', 胸围: '92', 内侧腿长: '78' }, {})
  for (const item of goods) {
    const base = tailor(f, item)
    const old = base.vertices.slice()
    const moved = stand(base)
    assert.deepEqual(old, base.vertices)
    assert.notEqual(moved.vertices, base.vertices)
    assert.equal(moved.indices, base.indices)
    assert.ok(moved.vertices.every(Number.isFinite))
    assert.deepEqual(stand(base).vertices, moved.vertices)
    assert.ok(moved.vertices.some((n, j) => j % vertexFloats < 3 && Math.abs(n - old[j]) > 0.01))
  }
})
