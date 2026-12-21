import { route } from './tryon.mjs'
import { hairModel } from './face.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../dist/web/', import.meta.url))
const detectorRoot = fileURLToPath(new URL('../.local-ai/face/', import.meta.url))
const faceFiles = new Set([
  'face.mjs',
  'face_landmarker.task',
  hairModel.name,
  'vision_bundle.mjs',
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
])
const mime = {
  '.wasm': 'application/wasm',
  '.mjs': 'application/javascript',
  '.html': 'text/html;charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
}
const port = Number(process.env.PORT || 4178)
if (!fs.existsSync(root + 'index.html')) throw Error('请先执行 npm run build:web')
http
  .createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname.startsWith('/api/')) return route(req, res, url, port)
      if (url.pathname === '/favicon.ico') {
        res.writeHead(204).end()
        return
      }
      // 只提供固定清单中的模型文件，不暴露本地推理目录和虚拟环境。
      const resource = url.pathname.startsWith('/face/') ? url.pathname.slice(6) : ''
      let file
      if (faceFiles.has(resource)) {
        file =
          resource === 'face.mjs'
            ? fileURLToPath(new URL('./face.mjs', import.meta.url))
            : path.join(detectorRoot, resource)
      } else {
        file = path.resolve(
          root,
          '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)),
        )
        if (!file.startsWith(root)) throw Error()
      }
      if (!fs.statSync(file).isFile()) throw Error()
      res.writeHead(200, {
        'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
      })
      fs.createReadStream(file).pipe(res)
    } catch {
      res.writeHead(404).end()
    }
  })
  .listen(port, '127.0.0.1', () => console.log('搭衣预览 http://127.0.0.1:' + port))
