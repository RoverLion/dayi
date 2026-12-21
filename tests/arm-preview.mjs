import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { decode } from 'fast-png'

// 固定白底条纹衫和正面机位，沿双臂分别取多行最长连续肤色段的中位数，避开袖口和手掌。
function armWidth(image, top, bottom) {
  const { width, height, data, channels } = image
  return [0, 1].map((side) => {
    const rows = []
    for (let y = Math.round(height * top); y <= Math.round(height * bottom); y++) {
      let span = 0,
        peak = 0
      for (let x = Math.floor(0.18 * width); x < Math.ceil(0.405 * width); x++) {
        const k = (y * width + (side ? width - 1 - x : x)) * channels
        const skin = data[k] > 108 && data[k] - data[k + 1] > 12 && data[k] - data[k + 2] > 19
        span = skin ? span + 1 : 0
        peak = Math.max(peak, span)
      }
      rows.push(peak)
    }
    rows.sort((a, b) => a - b)
    return rows[Math.floor(rows.length / 2)]
  })
}

const port = 4316
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await once(server.stdout, 'data')
  mkdirSync('screenshots', { recursive: true })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1240, height: 880 } })
  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin)
  await tap('试穿这套')
  await tap('关闭精渲')
  await tap('穿上海魂条纹短袖')
  const save = async (name) => {
    const pending = page.waitForResponse(
      (r) => r.url() === origin + '/api/local-refine' && r.status() !== 429,
      { timeout: 180000 },
    )
    await tap('开启精渲')
    const response = await pending
    assert.ok(response.ok())
    const req = response.request().postDataJSON()
    const result = await response.json()
    assert.notEqual(req.guide, result.image)
    assert.equal(req.model, name.startsWith('male-') ? '男模' : '女模')
    assert.equal(req.yaw, 0)
    assert.equal(req.framing, 'full')
    assert.ok(req.items.some((item) => item.asset === 3))
    const images = []
    for (const [type, uri] of [
      ['guide', req.guide],
      ['ai', result.image],
    ]) {
      const buffer = Buffer.from(uri.split(',')[1], 'base64')
      const path = 'screenshots/arm-' + name + '-' + type + '.png'
      writeFileSync(path, buffer)
      images.push(decode(buffer))
    }
    await page.getByText('本机 AI · 0°', { exact: true }).waitFor()
    await tap('关闭精渲')
    console.log(name, result.seconds, '秒')
    return images
  }
  const change = async (label) => {
    await tap('体型设置')
    await tap(label)
    await tap('应用到试衣间')
    await page.getByText('3 件上身', { exact: true }).waitFor()
  }
  for (const [mode, name] of [
    ['女模', 'female'],
    ['男模', 'male'],
  ]) {
    await tap(mode)
    await change('默认')
    const normal = await save(name + '-default')
    await change('丰满')
    const full = await save(name + '-full')
    for (const [index, type] of ['引导图', 'AI 成图'].entries()) {
      for (const [part, lo, hi] of [
        ['上臂', 0.344, 0.362],
        ['前臂', 0.407, 0.443],
      ]) {
        const base = armWidth(normal[index], lo, hi)
        const changed = armWidth(full[index], lo, hi)
        console.log(mode, type, part, base, '→', changed)
        for (const side of [0, 1]) {
          assert.ok(base[side] > 14, '采样行未找到裸露手臂')
          assert.ok(changed[side] > base[side] * 1.055, type + part + '没有随丰满预设明显变化')
        }
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.kill()
}
