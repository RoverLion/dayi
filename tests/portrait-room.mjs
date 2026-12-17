import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { decode, encode } from 'fast-png'
import { chromium } from 'playwright-core'

const port = 4318
const origin = 'http://127.0.0.1:' + port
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (
      req.method() === 'POST' ||
      (/^https?:/.test(req.url()) && new URL(req.url()).origin !== origin)
    )
      errors.push('出现上传或站外请求')
  })
  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const capture = async (tag) => {
    await see('3D 精渲')
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    const canvas = page.locator('canvas').first()
    return decode(await canvas.screenshot({ path: 'screenshots/portrait-room-' + tag + '.png' }))
  }
  // 两张测试头像均取自项目的合成模特图集。界面用同一相机比较白模的光影与轮廓。
  const { width, height, channels, data } = decode(readFileSync('assets/figure/portrait.png'))
  async function fit(mode) {
    const row = (width * channels) / 2
    const pixels = Buffer.alloc(row * height)
    for (let y = 0; y < height; y++) {
      const offset = (y * 2 + Number(mode === '男模')) * row
      pixels.set(data.subarray(offset, offset + row), y * row)
    }
    const chooser = page.waitForEvent('filechooser')
    await tap('用本人照片生成脸模')
    await (
      await chooser
    ).setFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(encode({ width: width / 2, height, channels, data: pixels })),
    })
    await see('已拟合本人脸模 · ' + mode)
  }

  await page.goto(origin, { waitUntil: 'networkidle' })
  await tap('试穿这套')
  await tap('右转')
  await see('30°')
  await tap('照片建脸')
  await see('0°')
  await tap('方脸')
  await tap('低马尾')
  await see('已应用预设 · 女模')
  await tap('对比默认脸模')
  await see('默认脸模')
  await tap('切回预设')
  await see('脸型 · 方脸')
  await see('发型 · 低马尾')
  await tap('恢复默认')
  await see('脸型 · 原脸型')
  await fit('女模')
  await see('脸型 · 照片轮廓')
  await tap('圆脸')
  await tap('盘发')
  await see('脸型 · 圆脸')
  await see('发型 · 盘发')
  await tap('照片轮廓')
  await see('发型 · 盘发')
  await capture('female')
  await page.screenshot({ path: 'screenshots/portrait-room-phone.png' })
  await tap('白模')
  await see('白模只展示几何轮廓。')
  await tap('侧面')
  await see('90°')
  const mine = await capture('clay')
  await tap('对比默认脸模')
  await see('默认脸模')
  const base = await capture('clay-default')
  let changed = 0
  for (let y = Math.round(mine.height * 0.2); y < mine.height * 0.78; y++)
    for (let x = Math.round(mine.width * 0.25); x < mine.width * 0.85; x++) {
      const k = (y * mine.width + x) * mine.channels
      if (Math.abs(mine.data[k] - base.data[k]) > 4) changed++
    }
  assert.ok(changed > 100, '白模侧脸没有实际变化')
  await tap('切回本人脸模')
  await tap('男模')
  await tap('正面')
  await fit('男模')
  await tap('短寸')
  await tap('长脸')
  await capture('male')
  await tap('女模')
  await see('已拟合本人脸模 · 女模')
  await see('发型 · 盘发')
  await see('脸型 · 照片轮廓')
  await tap('移除脸模')
  await see('用本人照片生成脸模')
  await tap('男模')
  await see('已拟合本人脸模 · 男模')
  await see('发型 · 短寸')
  await see('脸型 · 长脸')
  await page.setViewportSize({ width: 1240, height: 880 })
  await see('3D 精渲')
  await page.screenshot({ path: 'screenshots/portrait-room-web.png' })
  await tap('完成')
  await see('30°')
  await see('3D 试衣间')
  await page.reload()
  await tap('试穿这套')
  await tap('照片建脸')
  await tap('男模')
  await see('用本人照片生成脸模')
  await see('脸型 · 原脸型')
  await see('发型 · 原发型')
  assert.equal(await page.getByText('切回本人脸模').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    '照片建脸入口、男女人像独立、白模侧脸变化、对比、移除、机位恢复和刷新清理通过',
    changed,
  )
} finally {
  await browser?.close()
  server.kill()
}
