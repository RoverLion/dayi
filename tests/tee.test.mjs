import { goods } from '../src/engine.ts'
import { figureProfile, humanMesh, wearing } from '../src/human.ts'
import { proportions, tailor, vertexFloats } from '../src/tailor.ts'
import { stand } from '../src/pose.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decode } from 'fast-png'
import { measureCloth } from '../src/fitting.ts'
import { whiteBackgroundTee, createTee } from '../src/tee.ts'

const image = whiteBackgroundTee(decode(readFileSync('assets/p3.png')))
const tee = createTee(measureCloth(image))
function rgb(raw, { u, v }) {
  const k = (Math.floor(v * raw.height) * raw.width + Math.floor(u * raw.width)) * 4
  assert.ok(raw.data[k + 3] > 150, '取样落入透明区 ' + u + ' ' + v)
  return [...raw.data.slice(k, k + 3)]
}
test('单件平铺图按净胸宽量腰和下摆，前后横纹从领下到下摆完整保留', () => {
  assert.ok(tee.waistRatio > 0.94 && tee.waistRatio < 1.03)
  assert.ok(tee.hemRatio > 1.18 && tee.hemRatio < 1.3)
  assert.ok(tee.cuff > 0.26 && tee.cuff < 0.36)
  assert.ok(tee.collar[2] > tee.collar[0] && tee.collar[1] < 55)
  for (const z of [-1, 1])
    for (const x of [-0.83, 0, 0.83]) {
      let count = 0,
        dark = false
      for (let i = 0; i <= 256; i++) {
        const next = rgb(image, tee.body(x, z, i / 256))[1] < 116
        if (next && !dark) count++
        dark = next
      }
      assert.equal(count, 16)
    }
})
test('左右袖使用独立斜片，袖口为深色横纹，全程避开抠图缝隙', () => {
  for (const sign of [-1, 1]) {
    assert.ok(tee.sleeve(-sign, 0, sign, 0).v > tee.sleeve(sign, 0, sign, 0).v + 0.04)
    for (let a = 0; a < 64; a++)
      for (let j = 0; j <= 40; j++) {
        const angle = (Math.PI * a) / 32
        const uv = tee.sleeve(Math.sin(angle), Math.cos(angle), sign, j / 40)
        assert.ok((uv.u - 0.5) * sign > 0.26)
        const color = rgb(image, uv)
        if (j === 0) assert.ok(color[1] < 110)
      }
  }
})
test('自选短袖从本图独立测量左右袖长和图案，色彩不借用样衣', () => {
  const make = (len) => {
    const raw = { width: 200, height: 200, data: new Uint8Array(200 * 200 * 4) }
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 200; x++) {
        const sleeve = x < 50 || x >= 150
        if (sleeve && (y < 18 || y >= len)) continue
        const color = !sleeve ? [93, 135, 166] : x < 50 ? [184, 50, 48] : [60, 160, 113]
        raw.data.set([...color, 255], 4 * (y * 200 + x))
      }
    return { raw, fit: createTee(measureCloth(raw)) }
  }
  const { raw, fit } = make(90)
  assert.ok(fit.cuff > make(63).fit.cuff + 0.08)
  assert.deepEqual(fit.collar, [93, 135, 166])
  assert.deepEqual(rgb(raw, fit.sleeve(0, 1, -1, 0.4)), [184, 50, 48])
  assert.deepEqual(rgb(raw, fit.sleeve(0, 1, 1, 0.4)), [60, 160, 113])
})
test('12° 试穿的短袖腰节收量，同一件衣服随身体围度改变，袖片与衣身不混用', () => {
  const cloth = measureCloth(image)
  assert.equal(createTee(cloth), createTee(cloth))
  const widthAt = (v, end, y) => {
    const xs = [],
      zs = []
    for (let j = 0; j < end; j += vertexFloats)
      if (Math.abs(v[j + 1] + 0.5 - y) < 0.003) {
        xs.push(v[j])
        zs.push(v[j + 2])
      }
    return [xs, zs].map((a) => Math.max(...a) - Math.min(...a))
  }
  function measure(model, profile = {}) {
    const f = proportions(figureProfile(profile, model), {})
    const mesh = stand(tailor(f, goods[3], cloth), f)
    const { vertices: v, sleeveOffset: end } = mesh
    for (let j = end; j < v.length; j += vertexFloats) {
      assert.ok(Math.abs(v[j + 9] - 0.5) > 0.26, '袖子需要独立使用对应的平铺裁片')
    }
    const [chest, depth] = widthAt(v, end, 0.728)
    const [waist, side] = widthAt(v, end, 0.63)
    return { chest, depth, waist, side }
  }
  for (const model of ['男模', '女模']) {
    const { chest, depth, waist, side } = measure(model)
    assert.ok(waist < chest * 0.93 && waist > chest * 0.79)
    assert.ok(side < depth * 0.93 && depth < chest * 0.8)
  }
  const narrow = measure('女模', { 胸围: '75', 腰围: '58', 肩宽: '34' })
  const broad = measure('女模', { 胸围: '106', 腰围: '93', 肩宽: '43' })
  assert.ok(broad.chest > narrow.chest * 1.16 && broad.waist > narrow.waist * 1.21)
})
test('丰满预设的短袖随上臂加宽，袖口不会只跟着手臂中心外移', () => {
  const cloth = measureCloth(image)
  function cuffDepth(model, profile) {
    const f = proportions(figureProfile(profile, model), {})
    const { vertices: v, sleeveOffset: begin } = tailor(f, goods[3], cloth)
    const z = []
    let edge = Infinity
    for (let i = begin; i < v.length; i += vertexFloats) edge = Math.min(edge, v[i + 1])
    for (let i = begin; i < v.length; i += vertexFloats)
      if (v[i + 1] < edge + 0.016 && v[i] > 0) z.push(v[i + 2])
    return Math.max(...z) - Math.min(...z)
  }
  for (const [model, chest, shoulder] of [
    ['女模', '106', '43'],
    ['男模', '115', '48'],
  ]) {
    const regular = cuffDepth(model, {})
    const broad = cuffDepth(model, { 胸围: chest, 肩宽: shoulder })
    assert.ok(broad > regular * 1.04 && broad < regular * 1.12)
  }
})

test('袖山取样远离平铺袖窿，条纹从近侧到远侧保持同色', () => {
  for (const sign of [-1, 1]) {
    for (const [t, dark] of [
      [0.6, false],
      [0.7, true],
      [0.8, false],
      [0.9, true],
    ]) {
      for (let col = -16; col <= 16; col++) {
        const x = col / 16
        const tone = rgb(image, tee.sleeve(x, Math.sqrt(1 - x * x), sign, t))
        assert.equal(tone[1] < 124, dark, [sign, t, col, tone].join(' '))
      }
    }
  }
})

test('不同肩宽下，短袖各圈从袖口至肩端均保持前片在后片之前', () => {
  const cloth = measureCloth(image)
  for (const [mode, profile] of [
    ['女模', {}],
    ['男模', {}],
    ['女模', { 胸围: '106', 肩宽: '43' }],
    ['男模', { 肩宽: '49', 胸围: '80' }],
  ]) {
    const f = proportions(figureProfile(profile, mode), {})
    const mesh = tailor(f, goods[3], cloth)
    for (const { vertices: v, sleeveOffset, clothUV } of [mesh, stand(mesh, f)]) {
      let count = 0
      for (let start = sleeveOffset / vertexFloats; start < v.length / vertexFloats; ) {
        let end = start + 1
        while (end < v.length / vertexFloats && clothUV[end * 3 + 1] === clothUV[start * 3 + 1])
          end++
        const mid = Math.floor((start + end) / 2)
        assert.ok(
          v[start * vertexFloats + 2] > v[mid * vertexFloats + 2] + 0.0005,
          mode + ' 袖山内翻 ' + count,
        )
        count++
        start = end
      }
      assert.ok(count > 40)
    }
  }
})

// 在肩峰内外各量一段轮廓斜率，防止衣身和袖子虽有重叠，侧缘仍像折断一样分成两级。
function shoulderSlope(mesh, half) {
  const { vertices: v, indices, sleeveOffset } = mesh
  const start = Math.round((half - 0.05) * 1000)
  const panels = [new Float64Array(62), new Float64Array(62)]
  for (let k = 0; k < indices.length; k++) {
    const a = indices[k] * vertexFloats,
      b = indices[k % 3 === 2 ? k - 2 : k + 1] * vertexFloats
    const left = v[a] * 1000 - start,
      right = v[b] * 1000 - start
    if (v[a + 1] < 0.24 || right <= left) continue
    const line = panels[Number(a >= sleeveOffset)]
    for (let x = Math.max(0, Math.ceil(left)); x < right && x < line.length; x++) {
      const h = v[a + 1] + ((v[b + 1] - v[a + 1]) * (x - left)) / (right - left)
      line[x] = Math.max(line[x], h)
    }
  }
  const [body, sleeve] = panels
  const seam = sleeve.findIndex((h, i) => h >= body[i] && body[i] > 0.26)
  assert.ok(seam >= 6 && seam < 56, mesh.garment.name + ' 肩缝两侧应有重叠')
  const slope = (edge, i) => (edge[i + 5] - edge[i]) / 0.005
  return slope(sleeve, seam + 1) - slope(body, seam - 6)
}
test('男女上衣从领根连续落到袖山，摆姿后肩缝没有明显的斜率突变', () => {
  for (const mode of ['女模', '男模']) {
    const f = proportions(figureProfile({}, mode), {})
    for (const id of [0, 1, 2, 3]) {
      const mesh = tailor(f, goods[id], id === 3 ? measureCloth(image) : undefined)
      for (const view of [mesh, stand(mesh, f)]) {
        const jump = shoulderSlope(view, f.sh)
        assert.ok(Math.abs(jump) < 0.25, mode + goods[id].name + ' 肩部斜率突变 ' + jump)
      }
    }
  }
})

test('同一件条纹短袖的两侧袖山与衣身明暗对齐，取样高度从袖口连续上升', () => {
  for (const sign of [-1, 1]) {
    const align = tee.alignStripes(sign, 0.51, 0.687)
    assert.ok(align)
    assert.equal(align(0.687), 0)
    let matched = 0
    for (let j = 0; j < 50; j++) {
      const y = 0.758 + j * 0.001
      const t = align(y)
      assert.ok(t > align(y - 0.001) && t <= 1)
      const body = rgb(image, tee.body(0.75 * sign, 0.66, (0.807 - y) / (0.807 - 0.51)))
      const sleeve = rgb(image, tee.sleeve(0, 1, sign, t))
      if (body[1] < 124 === sleeve[1] < 124) matched++
    }
    assert.ok(matched >= 41, '条纹对齐数量 ' + matched)
  }
})

test('男女短袖的后片从上背向后领持续抬高，后中缝不会采到前领', () => {
  for (const mode of ['男模', '女模']) {
    const f = proportions(figureProfile({}, mode), {})
    const mesh = tailor(f, goods[3], measureCloth(image))
    const { vertices: v, clothUV: uv, sleeveOffset } = mesh
    const columns = [[], []]
    for (let i = 0, k = 0; i < sleeveOffset; i += vertexFloats, k += 3) {
      if (Math.abs(v[i]) > 0.00001 || v[i + 2] >= 0 || uv[k + 1] < 0.814 || uv[k + 1] > 0.8451)
        continue
      const row = columns[Number(uv[k] > 0)]
      const height = v[i + 1] + 0.5
      if (row.length) assert.ok(height > row.at(-1), mode + ' 后领倒折 ' + height)
      row.push(height)
      if (uv[k + 1] < 0.84 && height > 0.798)
        assert.ok(Math.abs(v[i + 9] - 0.5) > 0.118, mode + ' 后背采到了前领')
    }
    assert.ok(columns.every((row) => row.length >= 10))
  }
})

test('男模换短袖时隐藏被盖住的胸片，切回衬衫能恢复', () => {
  const data = JSON.parse(readFileSync('assets/figure/male.json', 'utf8')).slice(0, 2)
  const figure = proportions(figureProfile({}, '男模'), {})
  const model = humanMesh(data, [], figure, '男模')
  const shirt = wearing(model, [goods[1]])[0]
  const crew = wearing(model, [goods[3]])[0]
  const chest = ({ indices, vertices: v }) =>
    indices.some((i) => {
      const y = v[i * vertexFloats + 1] + 0.5
      return y > 0.719 && y < 0.751 && v[i * vertexFloats + 2] > 0.025
    })
  assert.equal(chest(crew), false)
  assert.equal(chest(shirt), true)
  assert.equal(wearing(model, [goods[1]])[0], shirt)
})
