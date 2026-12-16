import test from 'node:test'
import assert from 'node:assert/strict'
import {
  combine,
  defaults,
  goods,
  marketLook,
  quoteRows,
  total,
  keyOf,
  compatible,
} from '../src/engine.ts'
import { segment, nearest, sections } from '../src/vision.ts'
import { parseSplat, mannequin, project } from '../src/splats.ts'
import { buildRequest } from '../service/tryon.mjs'
const owned = (i) => ({ ...goods[i], id: 'w' + i, owned: true })
const closet = [owned(0), owned(4), owned(8)]
test('衣柜为空时也能按风格找齐商品，首套 577 元', () => {
  const r = combine(defaults, [])
  assert.equal(keyOf(r.looks[0]), keyOf(marketLook(0)))
  assert.equal(total(r.looks[0]), 57700)
  assert.ok(r.looks.every((t) => total(t) <= 60000))
})
test('锁定自己的裤子，首套只需 408 元且换搭保留裤子', () => {
  const locked = owned(4)
  const r = combine({ ...defaults, mode: '混合搭配' }, [locked], [locked])
  assert.equal(total(r.looks[0]), 40800)
  assert.ok(r.looks.every((t) => t.some((g) => g.id === locked.id)))
})
test('纯衣柜不补货，无新增支出且在洗时提示缺件', () => {
  const q = { ...defaults, mode: '我的衣柜' }
  assert.equal(total(combine(q, closet).looks[0]), 0)
  assert.match(
    combine(
      q,
      closet.map((x, i) => (i ? x : { ...x, laundry: true })),
    ).msg,
    /上衣/,
  )
  assert.equal(combine(q, closet, [goods[0]]).looks.length, 0)
})
test('预算不足不减件，不移除锁定项', () => {
  assert.match(combine({ ...defaults, budget: '10' }, []).msg, /还差/)
  assert.equal(combine({ ...defaults, budget: '300' }, [], [goods[0]]).looks.length, 0)
})
test('材质禁忌同时排除未知成分，不把成分推断当确认', () => {
  const q = { ...defaults, avoid: '羊毛、牛皮' }
  assert.equal(compatible({ ...goods[4], fabric: '未知' }, q), false)
  assert.equal(compatible(goods[13], q), false)
  assert.ok(
    combine(q, [])
      .looks.flat()
      .every((i) => !i.fabric.includes('牛皮')),
  )
})
test('裙装与上衣互斥，支持外套及包袋', () => {
  const q = { ...defaults, budget: '', dress: '连衣裙', bag: true, coat: true }
  const looks = combine(q, []).looks
  assert.deepEqual(
    looks[0].map((g) => g.slot),
    ['连衣裙', '外套', '鞋履', '包袋'],
  )
  assert.equal(combine(q, [], [goods[0]]).looks.length, 0)
  assert.equal(combine({ ...q, gender: '男装' }, []).looks.length, 0)
})
test('已穿过降低近期同套优先级', () => {
  const key = keyOf(marketLook(0))
  assert.notEqual(
    keyOf(combine(defaults, [], [], [{ kind: 'wore', key, ids: key.split('|') }]).looks[0]),
    key,
  )
})
test('核价排除错码和未知运费，按含运费金额比较', () => {
  const prices = quoteRows(goods[0], 'M')
  assert.deepEqual(
    prices.map((p) => p.net),
    [18900, 19400, null, null],
  )
})
test('轮廓提取、色彩匹配、正侧面有效性检查', () => {
  const data = new Uint8Array(40 * 100 * 4).fill(255)
  assert.throws(() => segment({ width: 40, height: 100, data }))
  for (let y = 4; y < 95; y++)
    for (let x = 8; x < 32; x++) data.set([130, 36, 46, 255], 4 * (y * 40 + x))
  const raw = { width: 40, height: 100, data }
  const out = segment(raw)
  assert.equal(nearest(out.shape.tone), '酒红')
  assert.equal(out.img.width, 24)
  assert.equal(sections(raw).length, 100)
})
test('不同角度投影与人体数据改变真实三维点坐标', () => {
  const a = mannequin({}, {}),
    b = mannequin({ 腰围: '115' }, {}),
    f = project(a, 0, 0)
  assert.notDeepEqual(a.pts, b.pts)
  assert.ok(f.every(Number.isFinite))
  assert.ok(f.length > 5000)
  assert.notDeepEqual(f, project(a, (73.5 * Math.PI) / 180, (6 * Math.PI) / 180))
})
test('原始 splat 格式导入与非法点拒绝', () => {
  const data = new Uint8Array(64),
    v = new DataView(data.buffer)
  for (const i of [0, 32]) {
    v.setFloat32(i, i / 32, true)
    for (const j of [12, 16, 20]) v.setFloat32(i + j, 0.05, true)
    data.set([20, 50, 80, 255, 255, 128, 128, 128], i + 24)
  }
  assert.equal(parseSplat(data).count, 2)
  assert.throws(() => parseSplat(data.subarray(1)))
  v.setFloat32(0, NaN, true)
  assert.throws(() => parseSplat(data))
})
test('云试穿需主动同意、禁止外链输入，只组装请求不访问网络', () => {
  const args = {
    items: [
      { asset: 0, slot: '上衣' },
      { asset: 4, slot: '下装' },
      { asset: 8, slot: '鞋履' },
    ],
    portrait: 'data:image/jpeg;base64,YQ==',
  }
  assert.throws(() => buildRequest(args))
  assert.throws(() =>
    buildRequest({ ...args, consent: true, portrait: 'https://example.invalid/x.jpg' }),
  )
  const b = buildRequest({ ...args, consent: true })
  assert.equal(b.parameters.watermark, true)
  assert.equal(b.input.messages[0].content[1].image, args.portrait)
  assert.match(b.input.messages[0].content[0].image, /^data:image\/png/)
})
