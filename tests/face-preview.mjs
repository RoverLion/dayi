import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode, encode } from 'fast-png'
const male = process.argv.includes('--male')
const model = male ? '男模' : '女模'
const useAI = !male && process.env.DAYI_FACE_AI === '1'
const port = 4299
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: useAI ? '1' : '0' },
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
    if (msg.type() === 'error') console.log(msg.text().slice(0, 240))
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
    if (
      request.method() === 'POST' &&
      !(useAI && new URL(request.url()).pathname === '/api/local-refine')
    )
      remote.push('POST ' + request.url())
  })
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })

  const pickFace = async (file) => {
    const capture = page.waitForEvent('filechooser')
    await tap('用本人照片生成脸模')
    await (await capture).setFiles(file)
    await page
      .getByText(
        /已拟合本人脸模|未找到清晰|请选择|请正对|请使用|请摆正|未就绪|识别不完整|多张人脸|请让|脸部占据|请换/,
      )
      .first()
      .waitFor()
      .catch(async (e) => {
        console.log((await page.locator('body').innerText()).split('本人脸模').pop().slice(0, 220))
        throw e
      })
  }
  const frame = async (name) => {
    await page.getByText('3D 精渲', { exact: true }).waitFor()
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    const pic = decode(
      await page
        .locator('canvas')
        .first()
        .screenshot({ path: 'screenshots/' + (male ? 'male-' : '') + 'face-' + name + '.png' }),
    )
    const values = []
    for (let y = Math.floor(pic.height * 0.11); y < pic.height * 0.275; y++)
      for (let x = Math.floor(pic.width * 0.4); x < pic.width * 0.6; x++)
        values.push(pic.data[(y * pic.width + x) * pic.channels])
    return values
  }
  const delta = (a, b) => a.reduce((total, v, i) => total + Math.abs(v - b[i]), 0) / a.length
  await tap('试穿这套')
  if (male) await tap('男模')
  await tap('看上身')
  const before = await frame('before')
  await tap('体型设置')
  await pickFace('assets/p15.png')
  await expectText('未找到清晰人脸')
  await pickFace('assets/figure/portrait.png')
  await expectText('检测到多张人脸')
  // 测试只裁切项目已有合成图集，文件留在浏览器内存里。
  const { width, height, data, channels } = decode(readFileSync('assets/figure/portrait.png'))
  const single = Buffer.alloc((width / 2) * height * channels)
  const rowSize = (width * channels) / 2
  for (let y = 0; y < height; y++) {
    const start = (2 * y + Number(male)) * rowSize
    single.set(data.subarray(start, start + rowSize), y * rowSize)
  }
  await pickFace({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(encode({ width: width / 2, height, channels, data: single })),
  })

  await expectText('已拟合本人脸模 · ' + model)
  await tap('应用到试衣间')
  const after = await frame('applied')
  if (male) {
    await tap('女模')
    await frame('other')
    await tap('男模')
    assert.ok(delta(after, await frame('return')) < 0.2)
  }
  await tap('右转')
  await frame('three')
  await tap('侧面')
  await frame('profile')
  await tap('正面')
  if (male) await tap('穿上牛津纺衬衫')
  else {
    await tap('连衣裙')
    await tap('穿上泡泡袖长裙')
  }
  const changed = await frame('changed')
  await tap('体型设置')
  await expectText('已拟合本人脸模 · ' + model)
  await tap('移除脸模')
  await expectText('用本人照片生成脸模')
  await tap('应用到试衣间')
  const restored = await frame('removed')
  console.log('面部亮度差值', delta(before, after), delta(after, changed), delta(before, restored))
  assert.ok(delta(before, after) > 0.9)
  assert.ok(delta(after, changed) < delta(before, after))
  assert.ok(delta(before, restored) < delta(before, after))
  if (useAI) {
    // 仅在真实推理回归之后使用它生成的另一张合成正脸，避免依赖私人照片。
    await tap('体型设置')
    const photo = decode(readFileSync('screenshots/local-ai-dress-natural.png'))
    const region = Buffer.alloc(240 * 240 * photo.channels)
    for (let y = 0; y < 240; y++) {
      const row = (y * photo.width + 136) * photo.channels
      region.set(photo.data.subarray(row, row + 240 * photo.channels), y * 240 * photo.channels)
    }
    await pickFace({
      name: 'studio.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        encode({ width: 240, height: 240, channels: photo.channels, data: region }),
      ),
    })
    await expectText('已拟合本人脸模 · 女模')
    const next = page.waitForResponse(
      (response) => {
        if (!response.url().endsWith('/api/local-refine') || !response.ok()) return false
        return response.request().postDataJSON().personal === true
      },
      { timeout: 150000 },
    )
    await tap('应用到试衣间')
    const custom = await frame('custom')
    assert.ok(delta(custom, after) > 1)
    const response = await next
    const data = await response.json()
    assert.equal(data.cached, false)
    const body = response.request().postDataJSON()
    assert.equal(
      body.items.some((i) => i.asset === 15),
      true,
    )
    assert.equal(body.framing, 'upper')
    writeFileSync('screenshots/face-ai.png', Buffer.from(data.image.split(',')[1], 'base64'))
    await expectText('本机 AI · 0°')
    await tap('体型设置')
    await tap('移除脸模')
    await tap('应用到试衣间')
    assert.ok(delta(restored, await frame('reset')) < 0.8)
    console.log('独立合成头像与真实本机 AI 试穿通过')
  }
  assert.deepEqual(remote, [])
  assert.deepEqual(errors, [])
  console.log('本机人脸检测、无脸拒绝、换衣、旋转及移除通过')
} finally {
  await browser?.close()
  server.kill()
}
