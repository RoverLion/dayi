// 固定官方检测器及运行库版本，仅用于初次安装。运行时由预览服务同源加载。
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { hairModel } from './face.mjs'

const dir = new URL('../.local-ai/face/', import.meta.url)
const model =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/'
const library = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/'
const hair = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/hair_segmenter/float32/1/'
const files = {
  'face_landmarker.task': '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  'vision_bundle.mjs': '40f4123dfcd75cfa58add046919cc6f52fde66f009ff582997c09ba54c6ba27c',
  'wasm/vision_wasm_internal.js':
    '4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb',
  'wasm/vision_wasm_internal.wasm':
    'f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7',
  'wasm/vision_wasm_nosimd_internal.js':
    '927def7b465c51b86e4b3060f93646aca4e27121f4b8fc0483786e407ea9cf1f',
  'wasm/vision_wasm_nosimd_internal.wasm':
    '3821ea9b1f7fb8c549ef2a064ef5c85750bf375c545a49fd6eea0df44a95f1f4',
}
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
await mkdir(dir, { recursive: true })
async function install(name, hash, base) {
  const to = new URL(name.split('/').at(-1), dir)
  if (
    (await readFile(to)
      .then(sha)
      .catch(() => null)) !== hash
  ) {
    const response = await fetch(base + name, {
      signal: AbortSignal.timeout(90000),
    })
    if (!response.ok) throw Error('下载失败 ' + name + ' ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (sha(bytes) !== hash) throw Error('校验失败 ' + name)
    await writeFile(to, bytes)
  }
  console.log('已校验', name)
}
for (const [name, hash] of Object.entries(files)) {
  await install(name, hash, name.endsWith('.task') ? model : library)
}
try {
  await install(hairModel.name, hairModel.sha256, hair)
} catch (error) {
  console.warn('发型分割模型不可用，仍可手动选择发型。', error.message)
}
