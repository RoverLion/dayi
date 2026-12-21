import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
const port = 4289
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
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') console.log(msg.text().slice(0, 240))
  })
  const snap = async (name) => {
    await page.waitForTimeout(420)
    await page.screenshot({ path: 'screenshots/' + name + '.png' })
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const tap = async (name) => {
    await button(name).first().click()
  }
  const expectText = async (t) => await page.getByText(t, { exact: false }).first().waitFor()
  const file = async (name, f) => {
    const wait = page.waitForEvent('filechooser')
    await tap(name)
    const chooser = await wait
    await chooser.setFiles(path.resolve(f))
  }
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })

 await tap("试穿这套")
 await snap("fit")
 await tap("正面")
 await snap("face")
 await tap("侧面")
 await snap("side")
 await tap("背面")
 await snap("back")
 await tap("换回白模")
 await tap("正面")
 await snap("white")
 await tap("恢复穿搭")
 await tap('穿上海魂条纹短袖')
 await snap("stripe")
 await tap("连衣裙")
 await tap('穿上泡泡袖长裙')
 await snap("green")
 await tap('外套')
 await tap('穿上双排扣风衣')
 await tap('包袋')
 await tap('穿上通勤托特包')
 await tap('左转')
 await snap("combo")
 await page.setViewportSize({width:1280,height:831})
 await snap('desktop3d')
} finally {await browser?.close();server.kill()}
