import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { proportions, vertexFloats as stride } from '../src/tailor.ts'

// 用摆姿前的高度定位同一圈皮肤，在摆姿后的三角形边上插值，排除屈肘、抬腕和手臂外移。
function section(base, posed, side, height) {
  const { vertices, armWeights, indices } = posed
  const xs = []
  const zs = []
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i]
    const b = indices[i % 3 === 2 ? i - 2 : i + 1]
    if (armWeights[a] < 220 || armWeights[b] < 220 || side * vertices[a * stride] <= 0) continue
    const low = base.vertices[a * stride + 1] + 0.5
    const high = base.vertices[b * stride + 1] + 0.5
    if (low > height || high <= height) continue
    const t = (height - low) / (high - low)
    const at = (axis) => vertices[a * stride + axis] * (1 - t) + vertices[b * stride + axis] * t
    xs.push(at(0))
    zs.push(at(2))
  }
  assert.ok(xs.length >= 4, '未找到手臂截面 ' + height)
  const span = (values) => Math.max(...values) - Math.min(...values)
  return { 横向: span(xs), 纵深: span(zs) }
}

const sections = { 上臂: 0.695, 肘部: 0.636, 前臂上段: 0.6, 前臂中段: 0.56, 手腕: 0.49, 手掌: 0.45 }

for (const [mode, file, narrow, full] of [
  ['女模', 'female', [34, 75, 58, 82], [43, 106, 93, 112]],
  ['男模', 'male', [39, 84, 68, 86], [48, 115, 104, 119]],
]) {
  test(mode + '窄身到丰满时双臂正侧面随体型增厚，腕部收束且掌宽稳定', () => {
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8')).slice(0, 1)
    // 各预设的身高和内侧腿长相同，沿用各自模特默认值。
    function measure(values) {
      const keys = ['肩宽', '胸围', '腰围', '臀围']
      const profile = Object.fromEntries(values.map((v, i) => [keys[i], String(v)]))
      const shape = proportions(figureProfile(profile, mode), {})
      const base = humanMesh(data, [], shape, mode).parts[0]
      const posed = stand(base, shape)
      return [-1, 1].map((side) =>
        Object.fromEntries(
          Object.entries(sections).map(([name, h]) => [name, section(base, posed, side, h)]),
        ),
      )
    }
    const [slim, standard, fuller] = [narrow, [], full].map(measure)
    for (const side of [0, 1]) {
      for (const axis of ['横向', '纵深']) {
        const check = (part, lo, hi, source = fuller) => {
          const change = source[side][part][axis] / standard[side][part][axis]
          const where =
            (source === fuller ? '丰满' : '窄身') + (side ? '右侧' : '左侧') + part + axis
          assert.ok(change >= lo && change <= hi, where + '相对默认体型的直径比 ' + change)
        }
        // 保留调形余量，同时拒绝原先仅增加约 4% 的上臂或整条手臂等比放大。
        check('上臂', 1.12, 1.4)
        check('肘部', 1.05, 1.32)
        check('前臂上段', 1.08, 1.32)
        check('前臂中段', 1.05, 1.3)
        check('上臂', 0.8, 0.98, slim)
        check('前臂上段', 0.8, 0.99, slim)
        for (const source of [slim, fuller]) {
          check('手腕', 0.93, 1.09, source)
          check('手掌', 0.98, 1.02, source)
        }
      }
    }
  })
}
