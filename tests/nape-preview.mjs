import { chromium } from 'playwright-core'
import { decode } from 'fast-png'
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const port = 4399
const baseline = process.argv.includes('--baseline')
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
  stdio: 'inherit',
})
let browser
const folder = 'screenshots'
mkdirSync(folder, { recursive: true })
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    deviceScaleFactor: 2,
  })
  page.setDefaultTimeout(45000)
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
  const remote = []
  const origin = 'http://127.0.0.1:' + port
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin)
      remote.push(request.url())
    if (request.method() === 'POST') remote.push('POST ' + request.url())
  })
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  const canvas = page.locator('canvas').first()
  const frames = {}
  async function frame(tag) {
    await page.getByText('3D 精渲', { exact: true }).waitFor()
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    const path = folder + '/nape-' + (baseline ? 'before-' : 'after-') + tag + '.png'
    if (baseline && existsSync(path)) throw Error('已有后颈基准截图 ' + path)
    frames[tag] = decode(await canvas.screenshot({ path, scale: 'css' }))
  }
  await tap('试穿这套')
  await tap('看上身')
  await tap('外套')
  await tap('穿上羊毛混纺西装')
  for (const [mode, tag] of [
    ['女模', 'f'],
    ['男模', 'm'],
  ]) {
    await tap(mode)
    await tap('白模')
    await tap('正面')
    await frame(tag + '-front')
    const box = await canvas.boundingBox()
    const x = Math.round(box.x + box.width * 0.29),
      y = Math.round(box.y + box.height * 0.51)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 206, y, { steps: 6 })
    await page.mouse.up()
    await page.getByText('179°', { exact: true }).waitFor({ timeout: 6000 })
    await frame(tag + '-179')
    await tap('背面')
    await frame(tag + '-back')
    await tap('左转')
    await frame(tag + '-turn')
    await tap('侧面')
    await frame(tag + '-side')
    await tap('背面')
    await frame(tag + '-return')
    assert.equal(
      Buffer.compare(frames[tag + '-back'].data, frames[tag + '-return'].data),
      0,
      '转回背面后应保持一致',
    )
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  console.log('男女白模上身、179° 拖动、正侧背及转回原视角验证通过')
} finally {
  await browser?.close()
  server.kill()
}
