import test from 'node:test'
import assert from 'node:assert/strict'
import { portraitTone, skinGrain, skinPalette } from '../src/skin.ts'

test('男女预设使用各自的皮肤区域，透明和缺失图集走稳定的默认值', () => {
  const data = new Uint8Array(1536 * 1024 * 4)
  const atlas = { width: 1536, height: 1024, data }
  assert.deepEqual(portraitTone(atlas, true), portraitTone(undefined, true))
  const woman = [221, 188, 148],
    man = [180, 124, 102]
  for (let y = 240; y < 600; y++)
    for (let x = 0; x < 1536; x += 1) {
      const k = (y * 1536 + x) * 4
      data.set(x < 768 ? woman : man, k)
      data[k + 3] = x % 3 === 0 ? 0 : 255
      if (data[k + 3] === 0) data[k] = 0
    }
  assert.deepEqual(portraitTone(atlas, false), woman)
  assert.deepEqual(portraitTone(atlas, true), man)
})

test('躯干、手臂和手部去除底色色偏并保留原贴图明暗', () => {
  for (const male of [false, true]) {
    const apply = skinPalette(portraitTone(undefined, male), male)
    const trunk = male ? [212, 174, 148] : [223, 182, 151]
    const arm = male ? [201, 157, 128] : [216, 172, 138]
    const hand = male ? [194, 149, 127] : [216, 174, 150]
    function paint(rgb, weight, height, gain = 1) {
      const v = Float32Array.from([0, ...rgb.map((x) => (x * gain) / 255), 1])
      apply(v, 1, weight, height)
      assert.equal(v[0], 0)
      assert.equal(v[4], 1)
      return v.slice(1, 4)
    }
    const reference = paint(trunk, 0, 0.79)
    for (const [base, w, y] of [
      [arm, 1, 0.79],
      [hand, 1, 0.44],
      [trunk.map((c, i) => (c + arm[i]) / 2), 0.5, 0.79],
    ]) {
      for (const gain of [1, 0.7]) {
        const rgb = paint(base, w, y, gain)
        assert.ok(rgb.every((c, i) => Math.abs(c - gain * reference[i]) < 1e-6))
      }
    }
  }
})

test('三个频段的皮肤纹理可重复且边缘连续', () => {
  const texture = skinGrain()
  const { data, width, height } = texture
  assert.deepEqual(texture, skinGrain())
  assert.equal(width, height)
  assert.equal(width & (width - 1), 0)
  const total = [0, 0, 0],
    seam = [0, 0, 0]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = 4 * (y * width + x)
      assert.equal(data[k + 3], 255)
      for (let c = 0; c < 3; c++) {
        const diff = Math.abs(data[k + c] - data[4 * (y * width + ((x + 1) % width)) + c])
        total[c] += diff
        if (x === width - 1) seam[c] += diff
      }
    }
  assert.ok(total[0] > total[1] && total[1] > total[2] && total[2] > 0)
  assert.ok(seam.every((v, i) => v * width < 2 * total[i]))
})
