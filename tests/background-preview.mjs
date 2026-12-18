import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const port = 4293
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
  assert.equal(health.localState, 'ready', '请先启动本机推理')
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const cdp = await page.context().newCDPSession(page)
  const errors = []
  const posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (req.url() === origin + '/api/local-refine') posts.push(req)
  })
  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const timeout = 180_000
  await page.goto(origin)
  await tap('试穿这套')
  await tap('自然棚拍')
  await page.getByText('本机 AI · 0°', { exact: true }).waitFor({ timeout })
  assert.equal(posts.length, 1)
  assert.equal(posts[0].postDataJSON().strength, 'natural')
  assert.equal(posts[0].postDataJSON().framing, 'full')

  // 强制重绘排除缓存命中。让用户离开试衣页，并将整个网页真正挂起。
  const submitted = page.waitForRequest(origin + '/api/local-refine')
  await tap('重新生成')
  const request = await submitted
  const id = request.headers()['x-dayi-job']
  assert.equal(request.headers()['x-dayi-background'], '1')
  assert.match(id, /^[a-f0-9]{32}$/)
  const body = request.postDataJSON()
  assert.equal(body.regenerate, true)
  assert.equal(body.strength, 'natural')
  assert.equal(body.framing, 'full')
  await tap('返回')
  await tap('衣柜')
  await page.getByText('试穿图正在生成').waitFor()
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })

  // 通过独立的测试进程观测真实推理，不能依赖被挂起的页面轮询。
  const stages = new Set()
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const info = await (await fetch(origin + '/api/local-progress?id=' + id)).json()
    if (info.stage !== 'waiting') stages.add(info.stage)
    else if (stages.size > 0) break
    // CUDA 的采样阶段可能只持续几十毫秒，独立轮询不能跨过整段推理。
    await delay(15)
  }
  assert.ok(stages.has('denoising'), '网页挂起时未观察到采样')
  assert.ok(Date.now() - started < timeout, '挂起期间推理未完成')
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  await page.bringToFront()
  await page.getByText('试穿图已生成').waitFor()
  const result = await (await request.response()).json()
  assert.equal(result.cached, false)
  assert.ok(result.seconds > 0)
  assert.notEqual(result.image, body.guide)
  await tap('返回试衣间')
  await page.waitForFunction(
    (uri) =>
      Array.from(document.images).some(
        (img) => img.src === uri && img.complete && img.naturalWidth,
      ),
    result.image,
  )
  await page.waitForTimeout(1200)
  assert.equal(posts.length, 2, '恢复试穿不得追加任务')
  assert.deepEqual(errors, [])
  console.log(
    '离开试衣间并冻结网页后本机完成推理，返回显示原任务成图',
    [...stages],
    result.seconds,
    '秒',
  )
} finally {
  await browser?.close()
  server.kill()
}
