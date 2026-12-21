import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { encode } from 'fast-png'
import { buildRequest } from '../service/tryon.mjs'

function png(width, height, channels = 3) {
  const data = new Uint8Array(width * height * channels).fill(208)
  const bytes = encode({ width, height, channels, data })
  return 'data:image/png;base64,' + Buffer.from(bytes).toString('base64')
}
const basic = { consent: true, portrait: png(384, 640), items: [{ asset: 0, slot: '上衣' }] }
const guided = { ...basic, guide: png(384, 568), yaw: 90 }
const current = {
  modelOnly: true,
  consent: true,
  items: basic.items,
  guide: png(640, 960, 4),
  yaw: 225,
}
const content = (args) => buildRequest(args).input.messages[0].content

test('未提供镜头时沿用单品和本人双图、原始动作与背景', () => {
  const parts = content(basic)
  assert.equal(parts.length, 3)
  assert.equal(parts[1].image, basic.portrait)
  assert.match(parts[2].text, /原始动作与背景/)
})

test('仅用当前三维模特时，第二图是离屏高分辨率截图，保留比例、脸部和视角', () => {
  // 难以压缩的全尺寸帧，用来覆盖超出普通照片大小上限的场景。
  const data = randomBytes(640 * 960 * 4)
  const bytes = encode({ width: 640, height: 960, channels: 4, data })
  const guide = 'data:image/png;base64,' + Buffer.from(bytes).toString('base64')
  assert.ok(guide.length > 2_400_000)
  const parts = content({ ...current, guide })
  assert.equal(parts.length, 3)
  assert.match(parts[0].image, /^data:image\/png;base64,/)
  assert.equal(parts[1].image, guide)
  assert.match(parts[2].text, /第二张图.*三维模特.*身体比例.*脸部特征.*姿态.*视角/)
  assert.match(parts[2].text, /左侧转135度，呈后侧.*织纹.*肩线.*全身照/)
  assert.doesNotMatch(parts[2].text, /第三张图/)
  assert.throws(() => content({ ...basic, portrait: guide }))
})

test('模特模式仍须单独授权和有效的镜头，不接受混入本人照片或隐式切换', () => {
  for (const overrides of [
    { consent: false },
    { guide: undefined, yaw: undefined },
    { guide: undefined },
    { yaw: undefined },
    { portrait: basic.portrait },
    { modelOnly: 'true' },
    { modelOnly: false },
    { modelOnly: undefined },
    { items: [] },
  ])
    assert.throws(() => content({ ...current, ...overrides }))
})

test('第三图限定视角和取景，左右方向及前后关系与旋转一致', () => {
  for (const [yaw, view] of [
    [0, /正面朝向镜头/],
    [45, /右侧转45度，呈前侧/],
    [90, /正侧面，面部与脚尖朝画面右侧/],
    [135, /右侧转135度，呈后侧/],
    [180, /背面朝向镜头/],
    [225, /左侧转135度，呈后侧/],
    [270, /正侧面，面部与脚尖朝画面左侧/],
    [359, /左侧转1度，呈前侧/],
  ]) {
    const parts = content({ ...guided, yaw })
    assert.equal(parts.length, 4)
    assert.match(parts[0].image, /^data:image\/png;base64,/)
    assert.equal(parts[1].image, guided.portrait)
    assert.equal(parts[2].image, guided.guide)
    assert.match(parts[3].text, view)
    assert.match(parts[3].text, /上衣.*第三张图.*肩线.*全身照/)
    assert.doesNotMatch(parts[3].text, /原始动作与背景/)
  }
})

test('缺少授权、角度图不成对或引导图损坏时拒绝生成', () => {
  for (const yaw of [undefined, null, '90', -1, 360, 42.5])
    assert.throws(() => content({ ...guided, yaw }))
  for (const guide of [
    undefined,
    null,
    'https://example.invalid/guide.png',
    'data:image/png;base64,YQ==',
    guided.guide.slice(0, -16),
    guided.guide.replace('image/png', 'image/jpeg'),
    png(128, 256),
    png(768, 480),
    png(384, 1025),
  ])
    assert.throws(() => content({ ...guided, guide }))
  assert.throws(() => content({ ...guided, consent: false }))
  assert.throws(() => content({ ...guided, portrait: '' }))
})
