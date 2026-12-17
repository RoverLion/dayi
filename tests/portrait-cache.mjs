import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const port = 4331
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('预览未启动')
    }),
  ])
  const health = await (await fetch(origin + '/api/capabilities')).json()
  assert.equal(health.localState, 'ready', '请先启动本机推理服务')
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1230, height: 890 } })
  const messages = [],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (req.url().endsWith('/api/local-refine')) messages.push(req.postDataJSON())
  })
  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const see = (val) => page.getByText(val, { exact: true }).first().waitFor({ timeout: 150000 })
  await page.goto(origin)
  await tap('试穿这套')
  await see('本机 AI · 0°')
  const start = messages.length
  // 保持体型、视角、衣物不变，依次只改脸型、只改发型，最后恢复第一组。
  for (const [shape, hair, status] of [
    ['鹅蛋脸', '低马尾', 1],
    ['方脸', '低马尾', 2],
    ['方脸', '盘发', 3],
    ['鹅蛋脸', '低马尾', 3],
  ]) {
    await tap('照片建脸')
    await tap(shape)
    await tap(hair)
    await see('脸型 · ' + shape)
    await see('发型 · ' + hair)
    await tap('完成')
    await see('本机 AI · 0°')
    await page.waitForTimeout(1200)
    console.log(shape, hair, messages.length - start)
    assert.equal(messages.length - start, status)
    assert.equal(messages.at(-1).personal, true)
    if (status === 3 && shape === '鹅蛋脸') await see('复用本机成图')
  }
  assert.equal(new Set(messages.slice(start).map((m) => m.guide)).size, 3)
  assert.deepEqual(errors, [])
  console.log('三套不同引导图，各触发一次真实精渲，返回同一组合复用成图')
} finally {
  await browser?.close()
  server.kill()
}
