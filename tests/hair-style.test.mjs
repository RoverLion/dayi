import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyHairStyle } from '../src/hairStyle.ts'
import { hairCloud } from '../src/fibers.ts'
import { figureProfile, humanMesh, clayModel } from '../src/human.ts'
import { poseHair, stand } from '../src/pose.ts'
import { refineSurface } from '../src/surface.ts'
import { proportions, vertexFloats as stride } from '../src/tailor.ts'

function support(mesh, angle) {
  let depth = -Infinity
  const v = mesh.vertices
  for (let i = 0; i < v.length; i += stride) {
    const y = v[i + 1] - 0.44
    if (y >= -0.02) depth = Math.max(depth, Math.sin(angle) * y - Math.cos(angle) * v[i + 2])
  }
  return depth
}

for (const mode of ['女模', '男模']) {
  const male = mode === '男模'
  const styles = male ? ['短寸', '蓬松短发'] : ['低马尾', '盘发', '齐肩短发']
  const raw = JSON.parse(
    readFileSync('assets/figure/' + (male ? 'male' : 'female') + '.json', 'utf8'),
  )
  const figure = proportions(figureProfile({}, mode), {})
  const base = humanMesh(raw, [], figure, mode)
  const original = base.parts[4]

  test(mode + '原发型偏分两侧都有贴近颅顶的半透明碎发', () => {
    const { pts } = hairCloud(male)
    const apex = support(original, Math.PI / 2) + 0.44
    for (const side of [-1, 1]) {
      let count = 0
      for (let j = 0; j < pts.length; j += 13) {
        if (pts[j] * side <= 0 || Math.abs(pts[j + 2]) >= 0.012) continue
        if (pts[j + 1] > apex - 0.004 && pts[j + 6] < 0.4) count++
      }
      assert.ok(count >= 12)
    }
  })

  test(mode + '发型切换从原始发网开始，白模、跨模特预设与其余网格保持不动', () => {
    const clay = humanMesh(raw, [], figure, clayModel(mode))
    assert.equal(applyHairStyle(clay, styles[0], clayModel(mode)), clay)
    assert.equal(applyHairStyle(base, male ? '低马尾' : '短寸', mode), base)
    assert.equal(applyHairStyle(base, '原发型', mode), base)
    const before = original.vertices.slice()
    let current = base
    for (const style of styles) {
      current = applyHairStyle(current, style, mode)
      assert.equal(current.parts[4].hairStyle, style)
      assert.equal(applyHairStyle(base, style, mode).parts[4], current.parts[4])
      assert.equal(applyHairStyle(current, style, mode), current)
      assert.equal(current.under, base.under)
      current.parts.forEach((part, i) => {
        if (i !== 4) assert.equal(part, base.parts[i])
      })
    }
    assert.equal(applyHairStyle(current, '原发型', mode).parts[4], original)
    assert.deepEqual(original.vertices, before)
  })

  for (const style of styles) {
    test(style + '发网包覆后脑和头顶，转头后发丝、轮廓及索引均有效', () => {
      const hair = applyHairStyle(base, style, mode).parts[4]
      for (let i = 0; i <= 7; i++)
        assert.ok(support(hair, i * 0.3) > support(base.parts[0], i * 0.3) + 0.001)
      const posed = refineSurface(stand(hair, figure))
      assert.ok(posed.vertices.every(Number.isFinite))
      assert.ok(posed.vertices.length / stride < 65536)
      assert.ok(posed.indices.every((i) => i < posed.vertices.length / stride))
      const cloud = hairCloud(male, style)
      assert.ok(cloud.count > 1000 && cloud.count < 10000)
      assert.deepEqual(hairCloud(male, style).pts, cloud.pts)
      const { pts } = poseHair(cloud)
      assert.ok(pts.every(Number.isFinite))
      for (let i = 0; i < pts.length; i += 13) {
        const [a, b, c, d, e, f] = pts.subarray(i + 7, i + 13)
        assert.ok(
          a > 0 &&
            a * d > b * b &&
            a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - d * c) > 0,
        )
      }
      // 马尾要从左颈侧露出，盘发的发结应在后脑上方。两者在摆姿后仍要与高斯发丝一致。
      for (const v of [posed.vertices, pts]) {
        let left = 0,
          right = 0,
          knot = 0
        for (let i = 0; i < v.length; i += 13) {
          const x = v[i],
            y = v[i + 1],
            z = v[i + 2]
          if (y > 0.315 && y < 0.385 && x < -0.047) left++
          if (y > 0.315 && y < 0.385 && x > 0.047) right++
          if (y > 0.435 && z < -0.069) knot++
        }
        if (style === '低马尾') assert.ok(left > 100 && !right && !knot)
        if (style === '盘发') assert.ok(!left && !right && knot > 100)
      }
      // 实际发网和高斯发丝的高度都要变化，切成束发后不能残留披肩长发。
      for (const v of [hair.vertices, cloud.pts]) {
        const y = v.filter((_, i) => i % 13 === 1)
        if (style === '低马尾') assert.ok(Math.min(...y) > 0.23 && Math.min(...y) < 0.3)
        if (style === '盘发') assert.ok(Math.min(...y) > 0.38)
        if (style === '齐肩短发') assert.ok(Math.min(...y) > 0.29 && Math.min(...y) < 0.335)
        if (style === '短寸') assert.ok(Math.max(...y) < 0.502)
        if (style === '蓬松短发') assert.ok(Math.max(...y) > 0.506)
      }
    })
  }
}
