import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode } from 'fast-png'
const port = 4357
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
  page.setDefaultTimeout(20000)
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
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'domcontentloaded' })
  const see = (t) => page.getByText(t, { exact: true }).first().waitFor()
  const snap = async (id) => {
    await see('3D 精渲')
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(/暂用单色版型|三维渲染不可用|当前设备无法/).count(), 0)
    return decode(
      await page
        .locator('canvas')
        .first()
        .screenshot({ path: 'screenshots/store-' + id + '.png' }),
    )
  }
  const raw = new Map()
  await tap('试穿这套')
  for (const [mode, id] of [
    ['女模', 'female'],
    ['男模', 'male'],
  ]) {
    await tap(mode)
    await tap('正面')
    await see('3 件上身')
    await snap(id + '-outfit')
    await tap('白模')
    await see('3 件上身')
    await snap(id + '-clothed')
    await tap(mode)
    await tap('换回白模')
    await see('基础白模')
    const frames = []
    for (const [action, name] of [
      ['正面', 'front'],
      ['右转', 'angle'],
      ['侧面', 'side'],
      ['背面', 'back'],
    ]) {
      await tap(action)
      const { width, height, data, channels } = await snap(id + '-' + name)
      // 只在画布中间取样，检查光面白模确实在旋转，且未出现肤色或头发。
      const pixels = []
      let warm = 0,
        dark = 0
      for (let y = (0.05 * height) | 0; y < 0.84 * height; y += 2)
        for (let x = (0.28 * width) | 0; x < 0.72 * width; x += 2) {
          const j = (y * width + x) * channels
          if (data[j] - data[j + 2] > 32) warm++
          if (data[j] < 94) dark++
          pixels.push(data[j])
        }
      assert.ok(warm < 10 && dark < 20, id + ' 白模出现深色或暖色块 ' + warm + '/' + dark)
      frames.push(pixels)
    }
    const different = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 12).length / a.length
    assert.ok(different(frames[0], frames[2]) > 0.12, '正侧面未切换')
    assert.ok(different(frames[0], frames[3]) > 0.015, '正背面未切换')
    if (raw.has('female'))
      assert.ok(different(frames[0], raw.get('female')) > 0.05, '男女人台未切换')
    raw.set(id, frames[0])
    await tap('正面')
    await tap('恢复穿搭')
    await see('3 件上身')
    await snap(id + '-restored')
  }
  await tap('女模')
  await tap('连衣裙')
  await tap('穿上泡泡袖长裙')
  await tap('右转')
  await snap('dress')
  await tap('背面')
  await snap('dress-back')
  await tap('换回白模')
  await tap('正面')
  await tap('下装')
  await tap('穿上水洗牛仔裤')
  await snap('waist')
  await tap('上衣')
  await tap('穿上海魂条纹短袖')
  await snap('waist-tee')
  await tap('背面')
  await snap('waist-tee-back')
  assert.deepEqual(errors, [])
  console.log('原入口男女白模、四个视角、卸下与恢复穿搭、单穿裤装与叠穿验证通过')
} finally {
  await browser?.close()
  server.kill()
}
