// 从 Blender 的两个独立 OBJ 量取后颈。只传递相对弦线的深度，源顶点号与应用无关。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function profile(path) {
  const vertices = []
  const edges = new Map()
  let faces = 0
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const [kind, ...args] = line.split('#')[0].trim().split(/\s+/)
    if (kind === 'v') {
      const p = args.slice(0, 3).map(Number)
      if (p.length !== 3 || !p.every(Number.isFinite)) throw Error('顶点坐标有误')
      vertices.push(p)
    }
    if (kind !== 'f') continue
    faces++
    const ids = args
      .map((v) => Number(v.split('/')[0]))
      .map((i) => (i < 0 ? vertices.length + i : i - 1))
    for (let j = 0; j < ids.length; j++) {
      const a = ids[j],
        b = ids[(j + 1) % ids.length]
      const key = Math.min(a, b) + ':' + Math.max(a, b)
      edges.set(key, [a, b])
    }
  }
  let lo = Infinity,
    hi = -Infinity
  for (const [, , z] of vertices) {
    lo = Math.min(lo, z)
    hi = Math.max(hi, z)
  }
  const height = hi - lo
  if (!(height > 0) || !faces) throw Error('需要包含面和完整身高的 Z 向上人体 OBJ')
  const points = vertices.map(([x, y, z]) => [x / height, (z - lo) / height, -y / height])
  const depth = []
  for (let h = 820; h <= 900; h += 5) {
    let back = Infinity
    for (const [a, b] of edges.values()) {
      const p = points[a],
        q = points[b]
      if (!p || !q) throw Error('网格索引无效')
      if (p[1] < h / 1000 === q[1] < h / 1000) continue
      const t = (h / 1000 - p[1]) / (q[1] - p[1])
      if (Math.abs(p[0] + t * (q[0] - p[0])) > 0.005) continue
      back = Math.min(back, p[2] + t * (q[2] - p[2]))
    }
    if (!Number.isFinite(back)) throw Error('后颈截面缺失，请检查身高、朝向与中线 ' + h)
    depth.push(back)
  }
  const curve = depth.map((z, i) =>
    Math.round((z - depth[0] - ((depth.at(-1) - depth[0]) * i) / (depth.length - 1)) * 100000),
  )
  if (Math.max(...curve) < 250 || Math.max(...curve) > 1900 || Math.min(...curve) < -350)
    throw Error('后颈曲率超出范围，请检查姿态与朝向')
  console.log(path, vertices.length, '点', edges.size, '边', faces, '面', curve.length, '个截面')
  return curve
}

const [, , woman, man, out] = process.argv
if (
  !woman ||
  !man ||
  !out ||
  !out.endsWith('.ts') ||
  [woman, man].some((p) => resolve(p) === resolve(out))
)
  throw Error('用法 node scripts/measure-neck.mjs female.obj male.obj src/neckProfile.ts')
const profiles = [profile(woman), profile(man)]
const lines = profiles.map(
  (values, i) =>
    'export const ' + (i ? 'maleNape' : 'femaleNape') + ' = [' + values.join(', ') + ']',
)
writeFileSync(
  out,
  [
    '// 来自 scripts/measure-neck.mjs。每隔身高的 0.5% 取样一次，数值单位为身高的十万分之一。',
    ...lines,
    '',
  ].join('\n'),
)
