import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { decode } from 'fast-png'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { refineSurface } from '../src/surface.ts'
import { proportions, vertexFloats } from '../src/tailor.ts'

const { width, height, data, channels } = decode(readFileSync('assets/figure/portrait.png'))
for (const mode of ['女模', '男模']) {
  const male = mode === '男模'
  const asset = male ? 'male' : 'female'
  const parts = JSON.parse(readFileSync('assets/figure/' + asset + '.json', 'utf8'))
  const shape = proportions(figureProfile({}, mode), {})
  const [skin] = humanMesh(parts, [], shape, mode).parts

  test(mode + '侧颊及下颌的纹理采样避开人像图集的灰背景', () => {
    // 检查摆姿与细分后真正送入渲染器的采样中心及其邻域。背景的红、蓝通道几乎相等。
    const { vertices, indices } = refineSurface(stand(skin, shape))
    const center = male ? 1155 : 391
    const sides = [0, 0]
    for (const id of new Set(indices)) {
      const j = id * vertexFloats
      if (vertices[j + 11] < 0.04) continue
      const u = Math.floor(vertices[j + 9] * width)
      const t = Math.floor(vertices[j + 10] * height)
      if (t < 572 || t > 850 || Math.abs(u - center) < 120) continue
      sides[Number(u > center)]++
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          const at = ((t + dy) * width + u + dx) * channels
          assert.ok(data[at] - data[at + 2] > 18, '采样落到下颌外侧 ' + [u + dx, t + dy])
        }
      }
    }
    assert.ok(sides.every((count) => count > 120))
  })

  test(mode + '侧面的上唇位于鼻尖和下巴前缘之间', () => {
    const v = skin.vertices
    const tip = (height) => {
      let depth = -Infinity
      for (let j = 0; j < v.length; j += vertexFloats) {
        if (Math.abs(v[j]) < 0.003 && Math.abs(v[j + 1] + 0.5 - height) < 0.003)
          depth = Math.max(depth, v[j + 2])
      }
      return depth
    }
    const nose = tip(0.908)
    const upperLip = tip(male ? 0.892 : 0.895)
    const chin = tip(male ? 0.874 : 0.877)
    assert.ok(nose - upperLip > 0.0045)
    assert.ok(upperLip > chin && upperLip - chin < 0.004)
  })
}
