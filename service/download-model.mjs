import { readFile, mkdir, stat, rename, writeFile, open } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const portrait = process.argv.includes('--portrait')
const base = fileURLToPath(new URL(portrait ? '../.local-ai/' : '../.local-ai/dreamshaper/', import.meta.url))
const files = portrait
  ? [['gfpgan_1.4.onnx', 340299087, 'accc4757b26bdb89b32b4d3500d4f79c9dff97c1dd7c7104bf9dcb95e3311385']]
  : JSON.parse(await readFile(new URL('./openvino-model.json', import.meta.url), 'utf8'))
const origins = portrait
  ? [
      'https://github.com/facefusion/facefusion-assets/releases/download/models-3.0.0/',
      'https://huggingface.co/facefusion/models-3.0.0/resolve/main/',
    ]
  : [
      'https://modelscope.cn/models/OpenVINO/LCM_Dreamshaper_v7-int8-ov/resolve/master/',
      'https://huggingface.co/OpenVINO/LCM_Dreamshaper_v7-int8-ov/resolve/main/',
    ]
const block = 8 * 1024 * 1024
async function verify(path, size, hash) {
  if ((await stat(path).catch(() => null))?.size !== size) return false
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(path)) digest.update(bytes)
  return digest.digest('hex') === hash
}
async function receive(file, start, end, size) {
  const partial = size > block
  for (let i = 0; i < 7; i++) {
    try {
      const url = origins[i % 2] + file + (partial ? '?part=' + start : '')
      const response = await fetch(url, {
        headers: partial ? { Range: 'bytes=' + start + '-' + end } : {},
        signal: AbortSignal.timeout(120000),
      })
      if (
        !response.ok ||
        (partial &&
          (response.status !== 206 ||
            !response.headers.get('content-range')?.startsWith('bytes ' + start + '-' + end + '/')))
      ) {
        await response.body?.cancel()
        throw Error('HTTP ' + response.status)
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length !== end - start + 1) throw Error('分段长度不符')
      return bytes
    } catch (e) {
      console.log('重试', file, start, String(e).slice(0, 80))
      if (i === 6) throw e
      await delay(500 * (i + 1))
    }
  }
}
async function load([file, size, hash]) {
  if (!/^[\w.-]+(?:\/[\w.-]+)?$/.test(file) || file.includes('..')) throw Error('模型路径无效')
  const to = join(base, file)
  if (await verify(to, size, hash)) return
  await mkdir(dirname(to), { recursive: true })
  if (size <= block) await writeFile(to + '.part', await receive(file, 0, size - 1, size))
  else {
    // 分段写入，可以从上次成功的块继续。只有整个文件的哈希一致才启用模型。
    const progress = to + '.progress'
    const exists = await stat(to + '.part').catch(() => null)
    const done = new Set(
      exists ? JSON.parse(await readFile(progress, 'utf8').catch(() => '[]')) : [],
    )
    const output = await open(to + '.part', exists ? 'r+' : 'w+')
    let next = 0,
      writes = Promise.resolve()
    async function worker() {
      while (next < size) {
        const start = next
        next += block
        if (done.has(start)) continue
        const end = Math.min(start + block, size) - 1
        const buf = await receive(file, start, end, size)
        const result = await output.write(buf, 0, buf.length, start)
        if (result.bytesWritten !== buf.length) throw Error('写入不完整')
        done.add(start)
        writes = writes.then(() => writeFile(progress, JSON.stringify([...done])))
        await writes
        if (done.size % 8 === 0)
          console.log(file, Math.floor((100 * done.size) / Math.ceil(size / block)) + '%')
      }
    }
    try {
      const results = await Promise.allSettled(Array.from({ length: 5 }, worker))
      for (const r of results) if (r.status === 'rejected') throw r.reason
    } finally {
      await output.close()
    }
  }
  if (!(await verify(to + '.part', size, hash))) {
    if (size > block) await writeFile(to + '.progress', '[]')
    throw Error('校验失败 ' + file)
  }
  await rename(to + '.part', to)
  console.log('已核验', file)
}
const small = files.filter(([, size]) => size <= block)
const large = files.filter(([, size]) => size > block).sort((a, b) => b[1] - a[1])
async function queue(tasks) {
  while (tasks.length) await load(tasks.shift())
}
await Promise.all([queue(large), queue(small), queue(small)])
console.log(portrait ? '已核验 GFPGAN v1.4，重启本机推理服务后生效' : '本机推理模型已安装')
