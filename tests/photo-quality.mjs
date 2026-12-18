// 首次加 --baseline 留存原版。改动前加 --previous 留存上一轮，改动后不带参数更新新版。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { decode } from 'fast-png'
import { chromium } from 'playwright-core'

const baseline = process.argv.includes('--baseline')
const previous = process.argv.includes('--previous')
assert.ok(!(baseline && previous), '请选择一种对照版本')
const port = 4386
const origin = 'http://127.0.0.1:' + port
const cases = [
  ['female', '女模', 0, ['试穿这套', '看上身', '自然棚拍']],
  ['male', '男模', 1, ['穿上牛津纺衬衫', '男模']],
]
const path = (name, type) =>
  'screenshots/photo-' + (baseline ? 'before' : previous ? 'previous' : 'after') + '-' + name + '-' + type + '.png'
const photos = new Map()
mkdirSync('screenshots', { recursive: true })
if (baseline)
  for (const [name] of cases)
    for (const type of ['guide', 'render'])
      assert.ok(!existsSync(path(name, type)), '保留已有基准，停止写入 ' + path(name, type))

function png(name, type, uri) {
  assert.ok(uri?.startsWith('data:image/png;base64,'), name + ' 缺少 PNG')
  const bytes = Buffer.from(uri.split(',')[1], 'base64')
  const image = decode(bytes, { checkCrc: true })
  assert.equal(image.width * 3, image.height * 2)
  assert.ok(image.depth === 8 && [3, 4].includes(image.channels))
  if (type === 'guide') assert.deepEqual([image.width, image.height], [640, 960])
  else assert.ok(image.width >= 512, '自然棚拍宽度应至少为 512 像素')
  photos.set(path(name, type), bytes)
  return image
}

// 对齐像素中心，仅比较 RGB，排除透明度标记和 PNG 编码差异。
function colorChange(a, b) {
  let sum = 0
  for (let y = 0; y < b.height; y++) {
    const row = Math.floor(((y + 0.5) * a.height) / b.height) * a.width
    for (let x = 0; x < b.width; x++) {
      const i = (row + Math.floor(((x + 0.5) * a.width) / b.width)) * a.channels
      const j = (y * b.width + x) * b.channels
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[j + c])
    }
  }
  return sum / (b.width * b.height * 3)
}

const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('预览未启动')
    }),
  ])
  const health = await (await fetch(origin + '/api/capabilities')).json()
  assert.equal(health.localState, 'ready', '请先启动本机推理并等待就绪')
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    serviceWorkers: 'block',
  })
  const errors = []
  let requests = 0
  page.on('request', (r) => {
    if (r.url() === origin + '/api/local-refine') requests++
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(
    (url) => ['http:', 'https:'].includes(url.protocol) && url.origin !== origin,
    (route) => route.abort(),
  )
  await page.goto(origin, { waitUntil: 'networkidle' })
  for (const [name, model, top, buttons] of cases) {
    let clicked
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => {
          if (r.url() !== origin + '/api/local-refine' || r.status() === 429) return false
          const body = r.request().postDataJSON()
          return body.model === model && body.framing === 'upper' && body.strength === 'natural'
        },
        { timeout: 310_000 },
      ),
      (async () => {
        for (const label of buttons) {
          clicked = performance.now()
          await page.getByRole('button', { name: label, exact: true }).first().click()
        }
      })(),
    ])
    const body = response.request().postDataJSON()
    assert.equal(body.yaw, 0)
    assert.equal(body.tilt, 0.035)
    if (!baseline) {
      const detail = Buffer.from(body.headGuide.split(',')[1], 'base64')
      const head = decode(detail, { checkCrc: true })
      assert.deepEqual([head.width, head.height], [512, 512])
      photos.set(path(name, 'head'), detail)
    }
    assert.deepEqual(body.items.map((item) => item.asset).sort((a, b) => a - b), [top, 4, 8])
    const result = await response.json()
    assert.ok(response.ok(), model + ' 推理失败 ' + response.status() + ' ' + result.error)
    assert.ok(Number.isFinite(result.seconds) && result.seconds >= 0)
    await page.waitForFunction(
      (uri) => {
        const img = Array.from(document.images).find((item) => item.src === uri)
        if (!img?.complete || !img.naturalWidth) return false
        for (let node = img.parentElement; node; node = node.parentElement)
          if (Number(getComputedStyle(node).opacity) < 0.99) return false
        return true
      },
      result.image,
    )
    const elapsed = performance.now() - clicked
    const guide = png(name, 'guide', body.guide)
    const render = png(name, 'render', result.image)
    const delta = colorChange(guide, render)
    assert.ok(delta > 1, model + ' 成图与引导图颜色变化过小')
    if (!baseline) {
      const count = requests
      const tap = (label) => page.getByRole('button', { name: label, exact: true }).first().click()
      await tap('人像特写')
      const download = page.waitForEvent('download')
      await tap('保存棚拍图')
      const portrait = await download
      assert.ok(portrait.suggestedFilename().endsWith('人像.png'))
      const file = path(name, 'portrait')
      await portrait.saveAs(file)
      const cropped = decode(readFileSync(file), { checkCrc: true })
      assert.equal(cropped.width, 2 * Math.round(render.width * 1.91 / 4.5 / 2))
      assert.equal(cropped.height, cropped.width * 1.5)
      const topRow = Math.round(render.height * 0.033)
      for (let y = 0; y < cropped.height; y += 8) {
        const from = ((y + topRow) * render.width + (render.width - cropped.width) / 2) * render.channels
        const to = y * cropped.width * cropped.channels
        for (const c of [0, 1, 2]) assert.equal(cropped.data[to + c], render.data[from + c])
      }
      await page.screenshot({ path: path(name, 'view') })
      await tap('返回上身')
      assert.equal(requests, count, '特写应复用上身成片')
    }
    console.log(
      model,
      render.width + '×' + render.height,
      result.cached ? '缓存' : result.seconds + ' 秒',
      '末次操作到成片可见',
      (elapsed / 1000).toFixed(2) + ' 秒',
      '平均通道差',
      delta.toFixed(2),
    )
  }
  assert.deepEqual(errors, [])
  for (const [file, bytes] of photos) writeFileSync(file, bytes, { flag: baseline ? 'wx' : 'w' })
} finally {
  await browser?.close()
  server.kill()
}
