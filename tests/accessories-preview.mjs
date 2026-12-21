import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
const port = 4367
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
  await tap('穿上圆领羊毛衫')
  await tap('下装')
  await tap('穿上宽松休闲裤')
  await tap('鞋履')
  await tap('穿上复古慢跑鞋')
  await tap('包袋')
  await tap('穿上小号手提包')
  const pending = page.waitForResponse(
    (r) => r.url().endsWith('/api/local-refine') && r.status() !== 429 &&
      r.request().postDataJSON().yaw === 357,
    { timeout: 140000 },
  )
  const rec = await canvas.boundingBox()
  const x = Math.floor(rec.x + rec.width * 0.5),
    y = Math.floor(rec.y + rec.height * 0.55)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 3.5, y, { steps: 2 })
  await page.mouse.up()
  await page.getByText('357°', { exact: true }).waitFor()
  const response = await pending
  const body = response.request().postDataJSON()
  const photo = await response.json()
  assert.ok(response.ok(), photo.error)
  assert.deepEqual(body.items.map((i) => i.asset).sort((a,b)=>a-b), [2,7,9,10])
  const prefix = 'screenshots/accessories-after'
  const save = (name, url) => {
    const file = Buffer.from(url.split(',')[1], 'base64')
    writeFileSync(prefix + '-' + name + '.png', file)
    return decode(file)
  }
  const guide = save('guide', body.guide)
  const ai = save('ai', photo.image)
  // 仅统计这次机位下可见的鞋包。覆盖面积与颜色误差一起检查，避免丢失遮罩或误用整张图。
  assert.equal(guide.channels, 4)
  for (const [name, tag] of [['手提包', 249], ['慢跑鞋', 252]]) {
    let count = 0, diff = 0
    const scale = ai.width / guide.width
    for (let y = 0; y < guide.height; y++)
      for (let x = 0; x < guide.width; x++) {
        const k = (y * guide.width + x) * 4
        if (guide.data[k + 3] !== tag) continue
        const row = Math.floor((y + 0.5) * scale)
        const col = Math.floor((x + 0.5) * scale)
        const i = (row * ai.width + col) * ai.channels
        for (let c = 0; c < 3; c++) diff += Math.abs(ai.data[i + c] - guide.data[k + c])
        count++
      }
    assert.ok(count > 3000 && count < 10000, name + ' 可见区域异常')
    console.log(name, count, '个可见像素，精修前后通道平均差', (diff / (count * 3)).toFixed(2))
    assert.ok(diff / (count * 3) < 17, name + ' 细节偏离模型')
  }
  await expectText('本机 AI · 357°')
  await page.waitForTimeout(480)
  await canvas.screenshot({ path: prefix + '.png' })
  await tap('看原模型')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  await canvas.screenshot({ path: prefix + '-3d.png' })
  await tap('侧面')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  await canvas.screenshot({ path: prefix + '-side.png' })
  await tap('正面')
  for (const [id, pattern, color] of [[10, '包袋 · 手提包', '酒红'], [9, '鞋履 · 运动鞋', '白']]) {
    await tap('拍照或选图换装')
    const picker = page.waitForEvent('filechooser')
    await tap('选择照片')
    await (await picker).setFiles('assets/p' + id + '.png')
    await expectText(pattern)
    assert.equal(await page.getByLabel('主要颜色').inputValue(), color)
    await tap('保存并 3D 试穿')
    await page.getByText('3D 精渲', { exact: true }).waitFor()
  }
  await canvas.screenshot({ path: prefix + '-import.png' })
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
} finally {
  await browser?.close()
  server.kill()
}
