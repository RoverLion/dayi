import assert from 'node:assert/strict'
import test from 'node:test'
import { hairCloud } from '../src/fibers.ts'
import { poseHair, stand } from '../src/pose.ts'
import { project, studioLens } from '../src/splats.ts'
import { sampling } from '../src/light.ts'
import { vertexFloats } from '../src/tailor.ts'

test('同一头部坐标的发网和高斯发束转头后仍然重合，协方差保持正定', () => {
  for (const male of [true, false]) {
    const source = hairCloud(male)
    const before = source.pts.slice()
    const cloud = poseHair(source)
    const vertices = new Float32Array(source.count * vertexFloats)
    for (let i = 0; i < source.count; i++) {
      vertices.set(before.subarray(i * 13, i * 13 + 3), i * vertexFloats)
    }
    const mesh = stand({ slot: '头发', vertices, indices: new Uint16Array() })
    for (let i = 0; i < source.count; i++) {
      for (let t = 0; t < 3; t++)
        assert.equal(cloud.pts[i * 13 + t], mesh.vertices[i * vertexFloats + t])
      const [a, b, c, d, e, f] = cloud.pts.subarray(i * 13 + 7, i * 13 + 13)
      assert.ok(
        a > 0 &&
          a * d > b * b &&
          a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - d * c) > 0,
      )
    }
    assert.deepEqual(source.pts, before)
  }
})

test('全身和近景使用同一长焦投影，椭圆与三维主轴的数值投影吻合', () => {
  const p = [0.047, 0.384, 0.066]
  const vars = [0.00011, 0.000029, 0.000004]
  const cloud = {
    pts: Float32Array.from([...p, 1, 1, 1, 1, vars[0], 0, 0, vars[1], 0, vars[2]]),
    count: 1,
  }
  const close = (actual, expected) =>
    assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' / ' + expected)
  for (const yaw of [0, 0.18, Math.PI / 2, Math.PI]) {
    for (const focus of [0, 0.222]) {
      const pitch = 0.17
      const camera = ([x, y, z]) => {
        const a = x * Math.cos(yaw) + z * Math.sin(yaw)
        const b = z * Math.cos(yaw) - x * Math.sin(yaw)
        const c = b * Math.cos(pitch) + y * Math.sin(pitch)
        const w = 1 - c * studioLens
        return [a / w, (y * Math.cos(pitch) - b * Math.sin(pitch) - focus) / w, c / w]
      }
      const pts = project(cloud, yaw, pitch, true, studioLens, focus)
      const [x, y, z] = camera(p)
      close(pts[0], x)
      close(pts[1], y)
      close(pts[9], z)
      let xx = 0,
        xy = 0,
        yy = 0
      for (let k = 0; k < 3; k++) {
        const moved = p.slice()
        moved[k] += 1e-6
        const [nx, ny] = camera(moved)
        const u = (nx - x) * 1e6,
          v = (ny - y) * 1e6
        xx += u * u * vars[k]
        xy += u * v * vars[k]
        yy += v * v * vars[k]
      }
      close(pts[2], xx)
      close(pts[3], xy)
      close(pts[4], yy)
    }
  }
})

test('小画布使用四样本，高像素密度设备限制离屏缓冲尺寸', () => {
  assert.equal(sampling(528, 628).zoom, 2)
  for (const [width, height] of [
    [1200, 1860],
    [2200, 660],
    [512, 2048],
  ]) {
    const result = sampling(width, height)
    assert.equal(result.zoom, 1)
    assert.ok(Math.max(result.width, result.height) <= 1024)
    assert.ok(Math.abs(result.width - (result.height * width) / height) < 1.5)
  }
})
