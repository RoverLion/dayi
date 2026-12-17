import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { goods } from '../src/engine.ts'
import { clayModel, figureProfile, humanMesh, wearing } from '../src/human.ts'
import { stand } from '../src/pose.ts'
import { studioHuman } from '../src/studioForm.ts'
import { proportions, vertexFloats as S } from '../src/tailor.ts'

const load = (name) => JSON.parse(readFileSync('assets/figure/' + name + '.json', 'utf8'))
const look = [goods[3], goods[7], goods[9]]

// 白模要求整网闭合。真人保留 MakeHuman 自带的开口，单独检查颈部和两腕的有向边。
function checkMesh({ vertices: v, indices: t, armWeights: w }, whole) {
  const n = v.length / S
  assert.ok(n > 0 && n <= 65536 && w.length === n && v.every(Number.isFinite))
  assert.ok(t instanceof Uint16Array && t.length > 0 && t.length % 3 === 0)
  const edges = new Map()
  const rings = [0, 0, 0]
  for (let i = 0; i < t.length; i++) {
    const a = t[i],
      b = t[i % 3 === 2 ? i - 2 : i + 1]
    assert.ok(a < n && a !== b, '三角面索引越界或重复')
    const key = a * 65536 + b
    edges.set(key, (edges.get(key) ?? 0) + 1)
  }
  for (const [key, count] of edges) {
    const a = Math.floor(key / 65536),
      b = key % 65536
    const h = v[a * S + 1] + 0.5
    const wrist = w[a] > 127 && h > 0.539 && h < 0.566
    const zone = wrist ? (v[a * S] < 0 ? 1 : 2) : h > 0.84 && h < 0.87 ? 0 : -1
    if (!whole && zone < 0) continue
    assert.ok(count === 1 && edges.get(b * 65536 + a) === 1, '单侧边或翻面 ' + a + '-' + b)
    const level = zone === 0 ? 0.855 : 0.5525
    if (zone >= 0 && h <= level && v[b * S + 1] + 0.5 > level) rings[zone]++
  }
  if (!whole)
    assert.ok(
      rings.every((n) => n >= 8),
      '缺失颈部或腕部接合环 ' + rings,
    )
}

// 在同一排皮肤上插值测量站姿臂围，手臂外移不会误算成增粗。
function circumference(base, posed, side, height) {
  const { indices, armWeights, vertices } = base
  let length = 0
  for (let i = 0; i < indices.length; i += 3) {
    const first = indices[i]
    if (armWeights[first] < 128 || vertices[first * S] * side <= 0) continue
    const points = []
    for (let k = 0; k < 3; k++) {
      const a = indices[i + k] * S,
        b = indices[i + ((k + 1) % 3)] * S
      const lo = vertices[a + 1] + 0.5,
        hi = vertices[b + 1] + 0.5
      if (lo < height === hi < height) continue
      const t = (height - lo) / (hi - lo)
      points.push([0, 1, 2].map((j) => posed.vertices[a + j] * (1 - t) + posed.vertices[b + j] * t))
    }
    if (points.length === 2) length += Math.hypot(...points[0].map((p, j) => p - points[1][j]))
  }
  return length
}

// 只读取实际绘制的面片，核对头部位置与纹理坐标。
function face({ vertices, indices }) {
  const data = []
  for (const i of indices) {
    const j = i * S
    if (vertices[j + 1] > 0.39) {
      data.push(vertices[j], vertices[j + 1], vertices[j + 2], vertices[j + 9], vertices[j + 10])
    }
  }
  return Float32Array.from(data)
}

for (const [mode, file, store, slim, full] of [
  ['女模', 'female', 'storeFemale', [34, 75, 58, 82], [43, 106, 93, 112]],
  ['男模', 'male', 'storeMale', [39, 84, 68, 86], [48, 115, 104, 119]],
]) {
  const [body] = load(store)
  const head = load(file)
  const shape = (values = []) => {
    const keys = ['肩宽', '胸围', '腰围', '臀围']
    const profile = Object.fromEntries(values.map((v, i) => [keys[i], String(v)]))
    return proportions(figureProfile(profile, mode), {})
  }

  test(mode + '白模不带五官，脱下衣物后还原闭合原网格', () => {
    const f = shape()
    const clay = studioHuman(body, head, [], f, clayModel(mode))
    const raw = Buffer.from(body[0], 'base64')
    const [rest] = wearing(clay, [])
    assert.equal(rest.material, 'clay')
    assert.ok(!rest.texture && stand(rest, f) === rest)
    checkMesh(rest, true)
    assert.equal(rest.vertices.length / S, raw.length / 14)
    for (let i = 0; i < raw.length / 14; i++) {
      for (let k = 0; k < 3; k++) {
        assert.equal(rest.vertices[i * S + k], Math.fround(raw.readInt16LE(i * 14 + k * 2) / 29000))
      }
    }
    const { buffer, byteOffset, byteLength } = rest.indices
    assert.deepEqual(Buffer.from(buffer, byteOffset, byteLength), Buffer.from(body[1], 'base64'))
    const original = structuredClone(rest)
    const dressed = wearing(clay, look)
    assert.equal(dressed.length, 1)
    assert.ok(dressed[0].material === 'clay' && dressed[0].indices.length < rest.indices.length)
    stand(dressed[0], f)
    assert.deepEqual(wearing(clay, []), [original])
  })

  test(mode + '穿戴保留五官和面部纹理坐标，反复换装不改原网格', () => {
    const f = shape()
    const avatar = studioHuman(body, head, [], f, mode)
    const original = structuredClone(avatar.parts[0])
    const reference = face(humanMesh(head, [], f, mode).parts[0])
    const [skin, ...features] = wearing(avatar, look)
    assert.equal(skin.material, 'skin')
    assert.deepEqual(
      features.map((m) => m.slot),
      ['眼睛', '眉毛', '睫毛', '头发'],
    )
    assert.ok(features.every((m) => m.indices.length > 0) && reference.length > 0)
    assert.deepEqual(face(skin), reference)
    assert.ok(skin.indices.length < original.indices.length)
    stand(skin, f)
    wearing(avatar, [])
    wearing(avatar, [look[0]])
    assert.deepEqual(avatar.parts[0], original)
  })

  test(mode + '偏瘦、默认、丰满的颈腕接缝闭合，站姿双臂围度逐步增大', () => {
    const sizes = [slim, [], full].map((values) => {
      const f = shape(values)
      const base = studioHuman(body, head, [], f, mode).parts[0]
      checkMesh(base, false)
      const posed = stand(base, f)
      return [-1, 1].flatMap((side) =>
        [0.66, 0.6, 0.5525].map((h) => circumference(base, posed, side, h)),
      )
    })
    const [thin, standard, fuller] = sizes
    standard.forEach((value, i) => {
      assert.ok(
        thin[i] > 0 && thin[i] < value * 0.99 && fuller[i] > value * 1.05,
        '第 ' + (i + 1) + ' 处臂围未随体型变化 ' + [thin[i], value, fuller[i]],
      )
    })
  })
}
