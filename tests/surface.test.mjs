import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { figureProfile, humanMesh } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { lampPitch, lampScale, lampSpace, lampYaw, penumbra } from '../src/softbox.ts'
import { project } from '../src/splats.ts'
import { refineSurface } from '../src/surface.ts'
import { proportions, vertexFloats as stride } from '../src/tailor.ts'

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' / ' + expected)
}

test('相邻三角形反向经过公共边时共享同一曲面中点，保留绕序、纹理和原网格', () => {
  const vertices = new Float32Array(4 * stride)
  for (let i = 0; i < 4; i++) {
    const u = i % 2,
      v = i >> 1
    vertices.set(
      [u * 0.04, v * 0.04, 0, (2 * u - 1) * 0.2, 0, Math.sqrt(0.96), u, v, 1, u, v, 1, 0.8],
      i * stride,
    )
  }
  const mesh = {
    slot: '人体',
    material: 'skin',
    vertices,
    indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
    armWeights: new Uint8Array([0, 0, 255, 255]),
  }
  const original = structuredClone(mesh)
  const result = refineSurface(mesh)
  assert.deepEqual(mesh, original)
  assert.equal(result.armWeights, undefined)
  assert.deepEqual(result.vertices.subarray(0, vertices.length), vertices)
  assert.equal(result.vertices.length, 9 * stride)
  assert.equal(result.indices.length, 8 * 3)
  // 两个旧三角形各有三个子面引用对角线中点，外边中点只属于一侧。
  const uses = new Uint8Array(9)
  for (const id of result.indices) uses[id]++
  const shared = uses.indexOf(6)
  assert.ok(shared >= 4)
  const mid = result.vertices.subarray(shared * stride, (shared + 1) * stride)
  close(mid[0], 0.02)
  close(mid[1], 0.02)
  assert.ok(mid[2] > 0 && mid[2] < 0.001)
  close(mid[5], 1)
  close(mid[9], 0.5)
  close(mid[10], 0.5)
  const p = result.vertices
  for (let i = 0; i < result.indices.length; i += 3) {
    const [a, b, c] = Array.from(result.indices.subarray(i, i + 3), (id) => id * stride)
    const area = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])
    close(area, 0.0004)
  }
  const clay = refineSurface({ ...mesh, material: 'clay' })
  assert.deepEqual(clay.vertices, result.vertices)
  assert.deepEqual(clay.indices, result.indices)
  const clayEye = { ...mesh, material: 'clay', slot: '眼睛' }
  assert.equal(refineSurface(clayEye), clayEye)
  for (const material of ['cloth', 'eyes', 'brows']) {
    const other = { ...mesh, material }
    assert.equal(refineSurface(other), other)
  }
})

test('原顶点少但边数超出 16 位索引范围时，返回完整原网格', () => {
  // 每对顶点都连一条边，370 个点可构成 68265 条不同的边。
  const faces = []
  for (let a = 1; a < 370; a++) for (let b = a + 1; b < 370; b++) faces.push(0, a, b)
  const mesh = {
    material: 'hair',
    vertices: new Float32Array(370 * stride),
    indices: Uint16Array.from(faces),
  }
  assert.equal(refineSurface(mesh), mesh)
})

for (const [mode, file] of [
  ['女模', 'female'],
  ['男模', 'male'],
]) {
  test(mode + '摆姿后的皮肤和发网完成四分细化，索引无溢出且新增法线归一', () => {
    const shape = proportions(figureProfile({}, mode), {})
    const data = JSON.parse(readFileSync('assets/figure/' + file + '.json', 'utf8'))
    const { parts } = humanMesh(data, [], shape, mode)
    for (const material of ['skin', 'hair']) {
      const source = stand(
        parts.find((part) => part.material === material),
        shape,
      )
      const refined = refineSurface(source)
      const { indices, vertices } = refined
      const count = vertices.length / stride
      const before = source.vertices.length / stride
      const edges = new Set()
      for (let i = 0; i < source.indices.length; i++) {
        const a = source.indices[i]
        const b = source.indices[i % 3 === 2 ? i - 2 : i + 1]
        edges.add(Math.min(a, b) * before + Math.max(a, b))
      }
      assert.ok(edges.size > 0)
      assert.equal(count, before + edges.size)
      assert.ok(count <= 65535)
      assert.ok(indices instanceof Uint16Array)
      assert.equal(indices.length, 4 * source.indices.length)
      assert.ok(indices.every((id) => id < count))
      assert.ok(indices.includes(count - 1))
      assert.ok(vertices.every(Number.isFinite))
      assert.deepEqual(vertices.subarray(0, source.vertices.length), source.vertices)
      for (let i = source.vertices.length; i < vertices.length; i += stride)
        close(Math.hypot(vertices[i + 3], vertices[i + 4], vertices[i + 5]), 1)
    }
  })
}

test('转台旋转到正侧背面时，网格和高斯发丝在柔光灯下的平面坐标、深度一致', () => {
  // 从实际着色器读取灯位，按正交基投影，与高斯的欧拉角投影独立比较。
  assert.ok(penumbra.includes(lampSpace))
  const key = lampSpace
    .match(/ray\s*=\s*normalize\(vec3\(([^)]+)\)\)/)[1]
    .split(',')
    .map(Number)
  const normalize = (v) => v.map((x) => x / Math.hypot(...v))
  const [a, b, c] = normalize(key)
  const [u, , w] = normalize([c, 0, -a])
  const axes = [
    [u, 0, w],
    [b * w, c * u - a * w, -b * u],
    [-a, -b, -c],
  ]
  const scale = lampSpace
    .match(/lampScale\s*=\s*vec3\(([^)]+)\)/)[1]
    .split(',')
    .map(Number)
  assert.deepEqual(scale, lampScale)
  for (const yaw of [0, -0.71, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    for (const [x, y, z] of [
      [0.048, 0.453, -0.07],
      [-0.09, 0.35, 0.04],
      [0.13, -0.46, 0.076],
    ]) {
      const cos = Math.cos(yaw),
        sin = Math.sin(yaw)
      const model = [x * cos + z * sin, y, z * cos - x * sin]
      const pts = Float32Array.from([x, y, z, 1, 1, 1, 1, 0.001, 0, 0, 0.001, 0, 0.001])
      const splat = project({ pts, count: 1 }, lampYaw + yaw, lampPitch, true)
      const clip = [splat[0], splat[1], -splat[9]]
      axes.forEach((axis, i) => {
        const dot = axis.reduce((sum, value, j) => sum + value * model[j], 0)
        close(clip[i] * lampScale[i], dot * scale[i])
      })
    }
  }
})
