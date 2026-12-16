import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
const port = 4292
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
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
  page.setDefaultTimeout(5000)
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
  // 首次连接本机预览单独计时，页面就绪后由试穿按钮和成图状态确认可操作。
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'domcontentloaded', timeout: 30000 })

  const failures = /暂用单色版型|三维渲染不可用|当前设备无法/
  const view = async (name) => {
    if (
      !['studio-fast', 'fturn', 'scan-file'].includes(name) &&
      (await page.getByRole('button', { name: '关闭精渲' }).count())
    )
      await page.getByText('3D 精渲', { exact: true }).waitFor()
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(failures).count(), 0)
    const frame = await page
      .locator('canvas')
      .first()
      .screenshot({ path: 'screenshots/' + (highResolution ? 'hd-' : '') + name + '.png' })
    // 仅比较画布中央，避免把按钮和数字识别为服装或人体。
    const { width, height, channels, data } = decode(frame)
    let visible = 0
    const buffer = []
    for (let y = 0; y < height; y += 2)
      for (let x = Math.floor(0.29 * width); x < width * 0.71; x += 2) {
        const k = (width * y + x) * channels
        if (data[k] < 160 || data[k + 1] < 154 || data[k + 2] < 142) visible++
        buffer.push(data[k], data[k + 1], data[k + 2])
      }
    assert.ok(visible > width * height * 0.001, name + ' 画布为空')
    return buffer
  }
  const different = (a, b) =>
    assert.ok(
      a.filter((v, i) => Math.abs(v - b[i]) > 18).length > a.length * 0.04,
      '模型或视角切换后画布没有明显变化',
    )
  await tap('试穿这套')
  await expectText('3 件上身')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  await page.waitForTimeout(300)
  const sharp = await view('studio-front')
  const download = page.waitForEvent('download')
  await tap('保存精渲图')
  const file = await download
  assert.match(file.suggestedFilename(), /女模-0度\.png/)
  await file.saveAs('screenshots/' + (highResolution ? 'hd-' : '') + 'rendered.png')
  await tap('关闭精渲')
  await expectText('3D 预览')
  const fast = await view('studio-fast')
  const changed = sharp.filter((v, i) => Math.abs(v - fast[i]) > 4).length / sharp.length
  assert.ok(changed > 0.03 && changed < 0.95, '静止后应该精修原视角，实际变化占比 ' + changed)
  await tap('开启精渲')
  await page.getByText('3D 精渲', { exact: true }).waitFor()
  const front = await view('f1')
  await tap('看上身')
  const near = await view('fnear')
  different(near, front)
  // 先确认拖动期间的低开销绘制，再检查松手后恢复完整渲染的同一视角。
  const box = await page.locator('canvas').first().boundingBox()
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  await page.mouse.move(centerX, centerY)
  await page.mouse.down()
  await page.mouse.move(centerX + 68, centerY + 13, { steps: 6 })
  const moving = await view('fturn')
  await page.mouse.up()
  different(near, moving)
  const settled = await view('fsettled')
  const drift = moving.filter((v, i) => Math.abs(v - settled[i]) > 40).length / moving.length
  assert.ok(drift < 0.06, '松手后出现大面积跳变 ' + drift)
  await tap('侧面')
  different(near, await view('fside'))
  await tap('背面')
  different(near, await view('fback'))
  await tap('正面')
  await tap('左转')
  await view('fthree')
  await tap('正面')
  for (let i = 0; i < 4; i++) await tap('放大')
  await view('knit-detail')
  await tap('侧面')
  await view('knit-side')
  await tap('复位')
  await tap('正面')
  const straight = await view('fstraight')
  await tap('侧面')
  different(straight, await view('fprofile'))
  await tap('正面')
  await tap('男模')
  different(straight, await view('m1'))
  await tap('穿上牛津纺衬衫')
  await tap('看上身')
  await view('mnear')
  await tap('右转')
  await view('mthree')
  await tap('侧面')
  await view('mprofile')
  await tap('正面')
  for (let i = 0; i < 4; i++) await tap('放大')
  await view('shirt-detail')
  await tap('侧面')
  await view('shirt-side')
  await tap('正面')
  await tap('穿上圆领羊毛衫')
  await view('wool-detail')
  await tap('复位')
  await tap('正面')
  await tap('穿上海魂条纹短袖')
  await tap('下装')
  await tap('穿上水洗牛仔裤')
  await view('mtee')
  await tap('白模')
  const clothedMale = await view('male-clay-tee')
  await tap('体型设置')
  await expectText('当前已应用')
  await tap('返回')
  await view('male-clay-return')
  await tap('女模')
  await tap('白模')
  different(clothedMale, await view('female-clay-tee'))
  await tap('男模')
  await tap('换回白模')
  await view('male-clay-base')
  await tap('体型设置')
  await tap('返回')
  await tap('恢复穿搭')
  await expectText('3 件上身')
  await view('male-restore')
  await tap('体型设置')
  await expectText('3 件上身')
  await view('scan-person')
  // 内存中构造一小片有深度的高斯点，验证外部文件能单独预览，返回时不丢失原搭配。
  const buffer = Buffer.alloc(32 * 625)
  for (let i = 0; i < 625; i++) {
    const j = i * 32
    buffer.writeFloatLE(((i % 25) - 12) / 48, j)
    buffer.writeFloatLE((Math.floor(i / 25) - 12) / 24, j + 4)
    buffer.writeFloatLE(Math.sin((i % 25) * 0.25) * 0.2, j + 8)
    for (const k of [12, 16, 20]) buffer.writeFloatLE(0.027, j + k)
    buffer.set([62, 98, 78, 228, 255, 128, 128, 128], j + 24)
  }
  const picker = page.waitForEvent('filechooser')
  await tap('导入 .splat 高斯模型')
  await (
    await picker
  ).setFiles({ name: 'demo.splat', mimeType: 'application/octet-stream', buffer })
  await expectText('625 个高斯点')
  await view('scan-file')
  await tap('返回试穿模特')
  await expectText('3 件上身')
  await tap('返回')
  await expectText('3 件上身')
  await tap('女模')
  await tap('连衣裙')
  await tap('穿上泡泡袖长裙')
  await view('fskirt')
  await tap('看上身')
  await view('dress-upper')
  await tap('看全身')
  await tap('外套')
  await tap('穿上双排扣风衣')
  await tap('包袋')
  await tap('穿上小号手提包')
  await tap('左转')
  await view('fcombo')
  await tap('侧面')
  await view('coat-side')
  await tap('背面')
  await view('coat-back')
  await tap('正面')
  await tap('左转')
  await tap('换回白模')
  const white = await view('fplain')
  await tap('女模')
  different(white, await view('fbase'))
  console.log('男女模特、白模、正侧背、近景、换装、体型与高斯导入验证通过')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.kill()
}
