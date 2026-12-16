import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
const port = 4392
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '1' },
  stdio: 'inherit',
})
let browser
mkdirSync('screenshots', { recursive: true })
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const highResolution = process.env.DAYI_DETAIL === '1'
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    deviceScaleFactor: highResolution ? 2 : 1,
  })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('console', (msg) => {
    if (/GL_INVALID|GL_INVALID_OPERATION|WebGL: INVALID|GLSL|三维试穿/.test(msg.text()))
      errors.push(msg.text())
    if (msg.type() === 'error' || msg.type() === 'warning') console.log(msg.text().slice(0, 240))
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const tap = async (name) => {
    await button(name).first().click()
  }
  const expectText = async (t) => await page.getByText(t, { exact: false }).first().waitFor()
  const remote = []
  page.on('request', (request) => {
    if (
      /^https?:/.test(request.url()) &&
      new URL(request.url()).origin !== 'http://127.0.0.1:' + port
    )
      remote.push(request.url())
    if (request.method() === 'POST' && !request.url().endsWith('/api/local-refine'))
      remote.push('POST ' + request.url())
  })
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })

  const canvas = page.locator('canvas').first()
  await tap('试穿这套')
  await tap('看上身')
  await tap('穿上海魂条纹短袖')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  await tap('自然棚拍')
  const rec = await canvas.boundingBox()
  const x = Math.floor(rec.x + rec.width * 0.5),
    y = Math.floor(rec.y + rec.height * 0.55)
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/local-refine') &&
      r.status() !== 429 &&
      r.request().postDataJSON().yaw === 12,
    { timeout: 140000 },
  )
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 14, y, { steps: 3 })
  await page.mouse.up()
  await page.getByText('12°', { exact: true }).waitFor()
  const out = await response
  assert.ok(out.ok())
  const photo = await out.json()
  const body = out.request().postDataJSON()
  assert.deepEqual(body.items.map((i) => i.asset).sort(), [3, 4, 8])
  assert.equal(body.strength, 'natural')
  assert.equal(body.framing, 'upper')
  assert.equal(body.model, '女模')
  // 在前片的中线上检查横纹是否保留，避免衣领和袖口的深色误计入正文。
  let guideStripes
  for (const [name, url] of [
    ['guide', body.guide],
    ['ai', photo.image],
  ]) {
    const file = Buffer.from(url.split(',')[1], 'base64')
    writeFileSync('screenshots/tee-' + name + '-12.png', file)
    const image = decode(file)
    const { width, height, channels, data } = image
    let count = 0,
      dark = false
    for (let j = Math.floor(height * 0.37); j < height * 0.89; j++) {
      const k = (j * width + Math.floor(width * 0.51)) * channels
      if (!dark && data[k + 1] < 100) {
        count++
        dark = true
      }
      if (data[k + 1] > 155) dark = false
    }
    console.log(name, '12° 深色横条', count)
    if (name === 'guide') {
      assert.equal(count, 16)
      guideStripes = count
    } else assert.ok(Math.abs(count - guideStripes) <= 1, '精修后横条数量偏离单品')
  }
  await expectText('本机 AI · 12°')
  await page.waitForTimeout(480)
  await canvas.screenshot({ path: 'screenshots/tee-photo-12.png' })
  await tap('看原模型')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  await canvas.screenshot({ path: 'screenshots/tee-12.png' })
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  console.log('12° 条纹短袖上身与本机精修通过', photo.cached, photo.seconds)
} finally {
  await browser?.close()
  server.kill()
}
