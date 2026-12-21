import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { decode } from 'fast-png'
import { chromium } from 'playwright-core'

const port = 4295
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
  stdio: 'inherit',
})
let browser
const errors = []

// 只采样肩部至大腿的模型区域，避开角度、提示和按钮。
function torso(frame) {
  const { width, height, channels, data } = decode(frame)
  const pixels = []
  for (let y = Math.round(height * 0.23); y < height * 0.64; y++) {
    for (let x = Math.round(width * 0.31); x < width * 0.69; x++) {
      const k = (width * y + x) * channels
      pixels.push((data[k] + data[k + 1] + data[k + 2]) / 3)
    }
  }
  assert.ok(pixels.filter((v) => v < 130).length > pixels.length * 0.04, '3D 画面中未发现衣物')
  return pixels
}

function compare(label, a, b) {
  assert.equal(a.length, b.length)
  const ratio = a.filter((v, i) => Math.abs(v - b[i]) > 12).length / a.length
  console.log(label, '躯干区域变化', (ratio * 100).toFixed(1) + '%')
  assert.ok(ratio > 0.015, label + ' 切换尺寸后变化过小')
}

try {
  mkdirSync('screenshots', { recursive: true })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--disable-background-networking', '--no-proxy-server'],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname === '/api/local-refine') {
      errors.push('不应访问 ' + url.origin + url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const visible = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const room = async (yaw) => {
    await visible('3D 试衣间')
    await visible('已穿 · 麻花针织开衫、直筒西裤、皮面乐福鞋')
    await visible('3 件上身')
    await visible(yaw + '°')
    await visible('3D 精渲')
  }
  const shot = async (size, yaw) => {
    await room(yaw)
    await page
      .getByText(/^已应用 ·/)
      .first()
      .waitFor({ state: 'hidden' })
    const path = 'screenshots/body-' + size + (yaw === 90 ? '-side.png' : '-front.png')
    return torso(await page.locator('canvas').first().screenshot({ path }))
  }
  const apply = async (name, yaw) => {
    await tap('体型设置')
    await visible('体型与扫描')
    await visible(yaw + '°')
    await tap(name)
    await tap('应用到试衣间')
    await room(yaw)
  }
  await page.goto(origin, { waitUntil: 'networkidle' })
  await tap('试穿这套')
  await tap('女模')
  const front = await shot('default', 0)
  await tap('侧面')
  const side = await shot('default', 90)
  await apply('窄身', 90)
  const slimSide = await shot('narrow', 90)
  await tap('正面')
  const slimFront = await shot('narrow', 0)
  await apply('丰满', 0)
  const fullFront = await shot('full', 0)
  await tap('侧面')
  const fullSide = await shot('full', 90)
  compare('正面窄身与默认', slimFront, front)
  compare('正面默认与丰满', front, fullFront)
  compare('侧面窄身与默认', slimSide, side)
  compare('侧面默认与丰满', side, fullSide)

  await tap('体型设置')
  await tap('编辑尺寸')
  const waist = page.getByLabel('腰围', { exact: true })
  assert.equal(await waist.inputValue(), '93')
  await waist.fill('0')
  const error = page.getByText('请输入大于 0 且小于 300 的厘米数')
  assert.equal(await error.count(), 0, '录入途中不应提前报错')
  await waist.press('Tab')
  await error.waitFor()
  await tap('保存档案')
  assert.equal(await waist.evaluate((input) => input === document.activeElement), true)
  await waist.fill('88.5')
  await error.waitFor({ state: 'hidden' })
  await tap('保存档案')
  await room(90)
  await page
    .getByText(/腰围\s*88\.5/)
    .first()
    .waitFor()

  // 改选示例后直接返回不应写入草稿，刷新后「我的」仍可读取已保存的自定义尺寸。
  await tap('体型设置')
  await tap('默认')
  await tap('返回')
  await room(90)
  await page.reload({ waitUntil: 'networkidle' })
  await tap('我的')
  await tap('档案')
  assert.equal(await waist.inputValue(), '88.5')
  await tap('保存档案')
  await visible('我的 3D 模特')
  assert.deepEqual(errors, [])
  console.log('女模尺寸、同套同机位、前侧画面与本机档案验证通过')
} finally {
  await browser?.close()
  server.kill()
}
