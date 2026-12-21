import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { humanMesh, figureProfile, clayModel } from '../src/human.ts'
import { proportions, vertexFloats as s } from '../src/tailor.ts'
import { stand } from '../src/pose.ts'

// 夹角由最终摆姿后真实三角面的叉积求得，和颜色、平滑法线、阴影贴图无关。
function napeAngles(model, figure) {
  const body = model.parts[0]
  const { vertices: v, indices: ix } = stand(body, figure)
  const adjacent = new Map()
  const angles = []
  for (let j = 0; j < ix.length; j += 3) {
    const a = ix[j],
      b = ix[j + 1],
      c = ix[j + 2]
    const point = (k) =>
      (body.vertices[a * s + k] + body.vertices[b * s + k] + body.vertices[c * s + k]) / 3
    if (point(1) < 0.327 || point(1) > 0.379 || point(2) > -0.013 || Math.abs(point(0)) > 0.027)
      continue
    const edge = (i) => [0, 1, 2].map((k) => v[i * s + k] - v[a * s + k])
    const [x, y, z] = edge(b),
      [u, w, t] = edge(c)
    const n = [y * t - z * w, z * u - x * t, x * w - y * u]
    const area = Math.hypot(...n)
    assert.ok(area > 1e-10, '颈部三角面退化')
    const unit = n.map((k) => k / area)
    for (const [i, k] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = Math.min(i, k) * 65536 + Math.max(i, k)
      const prev = adjacent.get(key)
      if (prev) {
        const dot = prev.reduce((total, val, axis) => total + val * unit[axis], 0)
        angles.push((Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI)
      } else adjacent.set(key, unit)
    }
  }
  angles.sort((a, b) => a - b)
  return [angles.length, angles[Math.floor(0.95 * angles.length)], angles.at(-1)]
}

for (const [sex, mode] of [
  ['female', '女模'],
  ['male', '男模'],
]) {
  const parts = JSON.parse(readFileSync('assets/figure/' + sex + '.json', 'utf8')).slice(0, 2)
  for (const [name, profile] of [
    ['默认', {}],
    ['窄肩', { 肩宽: '36', 胸围: '81', 腰围: '61' }],
    ['宽肩', { 肩宽: '47', 胸围: '106', 腰围: '92' }],
  ]) {
    test(mode + name + '白模和有肤色模特的后颈曲面保持一致、无尖锐折角', () => {
      const f = proportions(figureProfile(profile, mode), {})
      const normal = humanMesh(parts, [], f, mode)
      const white = humanMesh(parts, [], f, clayModel(mode))
      const [edges, p95, maximum] = napeAngles(normal, f)
      assert.deepEqual(napeAngles(white, f), [edges, p95, maximum])
      assert.ok(edges > 150, '参与测量的相邻三角面过少')
      assert.ok(p95 < 18, '后颈相邻面夹角 P95 为 ' + p95)
      assert.ok(maximum < (name === '默认' ? 25 : 32), '后颈相邻面最大夹角为 ' + maximum)
    })
  }
}
