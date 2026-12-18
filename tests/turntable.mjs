import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { decode, encode } from 'fast-png'
import { chromium } from 'playwright-core'

const port = 4296
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
  stdio: 'inherit',
})
const stale = Promise.withResolvers()
const latest = Promise.withResolvers()
const redraw = Promise.withResolvers()
const staleRedraw = Promise.withResolvers()
const upperPending = Promise.withResolvers()
const clearing = Promise.withResolvers()
let progressCount = 0
let queued = false
let progressMode = 'normal'
const stalledProgress = Promise.withResolvers()
const requests = []
let redrawCount = 0
let clearCount = 0
const jobs = new Map()
let currentStep = 1
const errors = []
let browser

function inspectHeadGuide({ headGuide, yaw }) {
  assert.ok(headGuide.startsWith('data:image/png;base64,'))
  const bytes = Buffer.from(headGuide.split(',')[1], 'base64')
  const { width, height, data, channels, depth } = decode(bytes, { checkCrc: true })
  assert.deepEqual([width, height, channels, depth], [512, 512, 4, 8])
  // 只比较头部范围，避开随换装变化的领口。转到侧面后，脸应移到发束前方。
  let hair = 0, skin = 0, hairX = 0, skinX = 0
  for (let y = 0; y < 360; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels
      const r = data[i], g = data[i + 1], b = data[i + 2]
      if (data[i + 3] < 240) continue
      if (r < 90) {
        hair++
        hairX += x
      }
      if (r > 125 && r - g > 9 && g > 65 && r - b > 12 && b < 180) {
        skin++
        skinX += x
      }
    }
  }
  assert.ok(hair > 5000 && skin > 1000, '头部近景应包含足够的头发与皮肤细节')
  const offset = skinX / skin - hairX / hair
  if (yaw === 0) assert.ok(Math.abs(offset) < 20, '正面近景应居中')
  if (yaw === 30 || yaw === 90) assert.ok(offset > 20, '斜面和侧面近景应朝向画面右侧')
}

function inspectGuide(body) {
  const needsHead = Math.min(body.yaw, 360 - body.yaw) < 106
  assert.deepEqual(Object.keys(body).sort(), [
    'framing',
    'guide',
    ...(needsHead ? ['headGuide'] : []),
    'items',
    'model',
    ...(body.regenerate === true ? ['regenerate'] : []),
    'strength',
    'tilt',
    'yaw',
  ])
  assert.equal(body.model, '女模')
  assert.ok(['fast', 'natural', 'faithful'].includes(body.strength))
  assert.ok(['full', 'upper'].includes(body.framing))
  assert.ok(Number.isFinite(body.tilt) && Math.abs(body.tilt) <= 0.36)
  assert.ok(Number.isInteger(body.yaw) && body.yaw >= 0 && body.yaw < 360)
  assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 3_600_000)
  if (needsHead) inspectHeadGuide(body)
  assert.equal(body.items.length, 3)
  for (const item of body.items) {
    assert.ok(Object.keys(item).every((k) => ['asset', 'slot', 'fabric', 'color'].includes(k)))
    assert.ok(['上衣', '下装', '鞋履'].includes(item.slot))
    assert.ok(Number.isInteger(item.asset))
    for (const text of [item.color, item.fabric]) {
      if (text === undefined) continue
      assert.ok(typeof text === 'string' && text.length <= 64)
      assert.doesNotMatch(text, /data:|blob:|https?:|base64|\d{11}/i)
    }
  }
  assert.ok(body.guide.startsWith('data:image/png;base64,'))
  const bytes = Buffer.from(body.guide.split(',')[1], 'base64')
  const { width, height, data, channels } = decode(bytes, { checkCrc: true })
  assert.deepEqual([width, height, channels], [640, 960, 4])
  if (body.framing !== 'full' || !body.items.some((item) => item.asset === 0)) return
  if (body.yaw === 90) {
    mkdirSync('screenshots', { recursive: true })
    writeFileSync('screenshots/pose-guide.png', bytes)
  }
  // 默认女模穿浅色开衫和深色长裤。用头发和脸部的相对位置判断左右方向。
  let upper = 0,
    lower = 0,
    hair = 0,
    skin = 0,
    hairX = 0,
    skinX = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * channels
      const r = data[k],
        g = data[k + 1],
        b = data[k + 2]
      if (data[k + 3] < 240) continue
      if (y < 22 && Math.max(r, g, b) < 145) assert.fail('离屏画幅顶部出现偏离头部的发丝')
      if (Math.max(r, g, b) < 145) {
        if (y < height * 0.46) upper++
        if (y > height * 0.54) lower++
      }
      if (y < height * 0.18) {
        if (r < 90) {
          hair++
          hairX += x
        }
        if (r > 125 && r - g > 9 && g > 65 && r - b > 12 && b < 180) {
          skin++
          skinX += x
        }
      }
    }
  }
  assert.ok(upper > 1000 && lower > upper, '引导图应包含头发和深色长裤，且没有上下翻转')
  if (body.yaw === 0) assert.ok(skin > 300, '正面应可见面部')
  if (body.yaw === 90) assert.ok(skin > 80 && skinX / skin > hairX / hair + 8, '侧脸应朝向画面右侧')
  if (body.yaw === 180) assert.ok(skin < 80, '背面不应看到正脸')
}

try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const phone = process.env.DAYI_PHONE === '1'
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1240, height: 880 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  // 测试进程回送当次实际渲染的引导图，不访问真实推理服务或任何外部地址。
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) {
      errors.push('发现外部请求 ' + url.origin)
      return route.abort()
    }
    if (!url.pathname.startsWith('/api/')) return route.continue()
    if (url.pathname === '/api/capabilities' && req.method() === 'GET')
      return route.fulfill({ json: { tryOn: false, localAI: true, localState: 'ready' } })
    if (url.pathname === '/api/local-cache/clear') {
      assert.equal(req.method(), 'POST')
      assert.equal(req.headers()['content-type'], 'application/json')
      assert.deepEqual(req.postDataJSON(), {})
      clearCount++
      return route.fulfill({ json: { cleared: true } })
    }
    if (url.pathname === '/api/local-progress' && req.method() === 'GET') {
      const id = url.searchParams.get('id')
      assert.ok(jobs.has(id))
      progressCount++
      if (queued)
        return route.fulfill({ json: { stage: 'waiting', step: 0, total: 0, queued: true } })
      if (progressMode === 'waiting')
        return route.fulfill({ json: { stage: 'waiting', step: 0, total: 0 } })
      if (progressMode === 'offline')
        return route.fulfill({ status: 503, json: { error: 'unavailable' } })
      if (progressMode === 'stalled') {
        await stalledProgress.promise
        return route.abort().catch(() => {})
      }
      return route.fulfill({
        json: { stage: currentStep === 1 ? 'denoising' : 'decoding', step: currentStep, total: 2 },
      })
    }
    if (url.pathname !== '/api/local-refine' || req.method() !== 'POST') {
      errors.push('发现未允许的接口 ' + url.pathname)
      return route.abort()
    }
    const body = req.postDataJSON()
    const job = req.headers()['x-dayi-job']
    assert.equal(req.headers()['x-dayi-background'], '1')
    assert.match(job, /^[a-f0-9]{32}$/)
    assert.ok(!jobs.has(job))
    jobs.set(job, body.yaw)
    requests.push(body)
    if (body.yaw === 30) await clearing.promise
    if (body.strength === 'natural') await upperPending.promise
    if (body.yaw === 210) await stale.promise
    if (body.yaw === 240) await latest.promise
    if (body.regenerate) {
      const attempt = ++redrawCount
      if (attempt === 1) {
        await redraw.promise
        // 重新编码同一张引导图，产生一个可识别的新地址，避免仅检查状态文案。
        const pixels = decode(Buffer.from(body.guide.split(',')[1], 'base64'))
        const bytes = encode(pixels, { zlib: { level: 1 } })
        const image = 'data:image/png;base64,' + Buffer.from(bytes).toString('base64')
        return route.fulfill({ json: { image, seconds: 2, cached: false } })
      }
      if (attempt === 2) return route.fulfill({ status: 500, json: { error: 'failed' } })
      if (attempt === 3) await staleRedraw.promise
    }
    await route.fulfill({ json: { image: body.guide, seconds: 4.5 } })
  })

  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const hidden = (value) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, value)
  const visible = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const title = page.getByText(/^本机 AI · \d+°$/)
  const nextRequest = () => page.waitForRequest(origin + '/api/local-refine')
  const imageLoaded = async (guide) => {
    // 除了标题，还要确认当前图像节点已加载本次结果，排除同角度换装沿用旧图。
    await page.waitForFunction(
      (guide) =>
        Array.from(document.images).some(
          (img) =>
            img.src === guide &&
            img.complete &&
            img.naturalWidth === 640 &&
            img.naturalHeight === 960,
        ),
      guide,
    )
  }
  const shown = async (body) => {
    await visible('本机 AI · ' + body.yaw + '°')
    await imageLoaded(body.guide)
  }
  const change = async (button, yaw, top = 0, framing = 'full') => {
    const [request] = await Promise.all([
      nextRequest(),
      tap(button).then(() => title.waitFor({ state: 'hidden' })),
    ])
    const body = request.postDataJSON()
    assert.equal(body.regenerate, undefined, '自动生成不应绕过缓存')
    assert.equal(body.yaw, yaw)
    assert.equal(body.framing, framing)
    assert.deepEqual(body.items.map((item) => item.asset).sort(), [top, 4, 8])
    return body
  }

  // 首次连接本机预览单独计时，页面就绪后由试穿按钮和成图状态确认可操作。
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const front = await change('试穿这套', 0)
  assert.equal(front.strength, 'fast')
  await visible('3 件上身')
  await shown(front)
  assert.equal(await page.getByText(/选择本人照片|云端 AI 试穿/).count(), 0)
  await tap('看原模型')
  await title.waitFor({ state: 'hidden' })
  await tap('看棚拍')
  await shown(front)
  assert.equal(requests.length, 1, '同一机位对照应复用生成结果')
  const side = await change('侧面', 90)
  await shown(side)
  const back = await change('背面', 180)
  await shown(back)

  // 让 210° 的结果在转到 240° 后才返回，并暂缓新结果，以便观察等待期间的画面。
  const old = await change('右转', 210)
  const next = nextRequest()
  await tap('右转')
  await visible('240°')
  stale.resolve()
  const current = (await next).postDataJSON()
  assert.equal(current.yaw, 240)
  assert.equal(await title.count(), 0, '等待当前角度出图时不应显示上一视角的结果')
  assert.equal(
    await page.evaluate(
      (uri) => Array.from(document.images).some((img) => img.src === uri),
      old.guide,
    ),
    false,
  )
  const bar = page.getByRole('progressbar', { name: '本机 AI 生图进度' })
  await visible('AI · 采样 1/2')
  assert.equal(await bar.getAttribute('value'), '1')
  assert.equal(await bar.getAttribute('max'), '3')
  if (phone) {
    const bounds = await page.locator('canvas').first().boundingBox()
    const box = await bar.boundingBox()
    assert.ok(box.y > bounds.y + bounds.height, '手机宽度下进度条不能遮住模特')
    assert.ok(box.x + box.width <= 390)
    await page.screenshot({ path: 'screenshots/phone-progress.png' })
  }
  // 切换标签只暂停进度轮询，回到前台立即恢复原任务。
  const sentBeforeHide = requests.length
  await hidden(true)
  await page.waitForTimeout(120)
  const paused = progressCount
  await page.waitForTimeout(1150)
  assert.equal(progressCount, paused, '后台不应持续查询进度')
  currentStep = 2
  await hidden(false)
  await visible('AI · 还原细节')
  assert.equal(await bar.getAttribute('value'), '2')
  await hidden(true)
  latest.resolve()
  await shown(current)
  await hidden(false)
  assert.equal(requests.length, sentBeforeHide, '切换标签不能重新提交')
  assert.equal(await bar.count(), 0)

  await tap('正面')
  await shown(front)
  await visible('复用本机成图')
  const refresh = page.getByRole('button', { name: '重新生成', exact: true })
  const refreshFront = async () => {
    const pending = nextRequest()
    await refresh.click()
    const body = (await pending).postDataJSON()
    assert.equal(body.regenerate, true)
    assert.equal(body.yaw, 0)
    assert.equal(body.framing, 'full')
    assert.equal(body.strength, 'fast')
    assert.deepEqual(body.items.map((item) => item.asset).sort(), [0, 4, 8])
  }
  // 暂停手动请求，确认等待期间旧图仍在，且无法连续提交。
  const replacement = page.waitForResponse(origin + '/api/local-refine')
  await refreshFront()
  await bar.waitFor()
  await imageLoaded(front.guide)
  assert.equal(await refresh.count(), 0, '正在重生时不能再次提交')
  assert.equal(redrawCount, 1)
  await tap('体型设置')
  await visible('体型与扫描')
  await tap('返回')
  await bar.waitFor()
  await imageLoaded(front.guide)
  assert.equal(redrawCount, 1, '进出体型设置时应接续当次重绘')
  redraw.resolve()
  const fresh = { ...front, guide: (await (await replacement).json()).image }
  assert.notEqual(fresh.guide, front.guide)
  await shown(fresh)
  await refreshFront()
  await visible('重新生成失败，已保留原图')
  await shown(fresh)
  await refresh.waitFor()
  assert.equal(redrawCount, 2)

  // 新一轮手动重生尚未返回时换装。迟到的重生结果不能覆盖新衣服或先前成功的缓存。
  await refreshFront()
  await bar.waitFor()
  await imageLoaded(fresh.guide)
  assert.equal(redrawCount, 3)
  const stripes = await change('穿上海魂条纹短袖', 0, 3)
  staleRedraw.resolve()
  assert.ok(stripes.guide !== front.guide, '换装后应重绘当前模特')
  await shown(stripes)
  const beforeReuse = requests.length
  await tap('穿上麻花针织开衫')
  await shown(fresh)
  await visible('复用本机成图')
  await tap('返回')
  await tap('试穿这套')
  await shown(fresh)
  await visible('复用本机成图')
  await tap('穿上海魂条纹短袖')
  await shown(stripes)
  await visible('复用本机成图')
  // 等过自动生图的防抖窗口，防止先显示缓存又偷偷重算。
  await page.waitForTimeout(1200)
  assert.equal(requests.length, beforeReuse, '换回同款或重新进入试衣页不得额外发起推理')
  const upper = await change('看上身', 0, 3, 'upper')
  assert.ok(upper.guide !== stripes.guide, '近景应重新捕获上身构图')
  await shown(upper)
  const faithful = await change('保留版型', 0, 3, 'upper')
  assert.equal(faithful.strength, 'faithful')
  await shown(faithful)
  // 停稳防抖期内就返回，仍应使用最后的上身构图。完成前后分别重进一次。
  const started = nextRequest()
  queued = true
  await tap('自然棚拍')
  await tap('返回')
  const natural = (await started).postDataJSON()
  assert.equal(natural.strength, 'natural')
  assert.equal(natural.framing, 'upper')
  await visible('试穿图正在生成')
  const count = requests.length
  await tap('衣柜')
  await tap('返回试衣间')
  await visible('AI · 排队中')
  queued = false
  progressMode = 'waiting'
  await visible('AI · 准备中')
  progressMode = 'offline'
  await visible('AI · 进度暂不可用')
  queued = true
  await visible('AI · 排队中')
  queued = false
  progressMode = 'stalled'
  await visible('AI · 进度暂不可用')
  progressMode = 'normal'
  stalledProgress.resolve()
  await visible('AI · 还原细节')
  await tap('返回')
  await visible('试穿图正在生成')
  upperPending.resolve()
  await visible('试穿图已生成')
  await tap('今日')
  await tap('返回试衣间')
  await shown(natural)
  await page.waitForTimeout(1100)
  assert.equal(requests.length, count, '从后台入口返回不能重复生图')
  const sent = requests.length
  await tap('快速预览')
  await visible('复用本机成图')
  assert.equal(requests.length, sent, '切回已有档位应该瞬时复用')
  // 停稳防抖期内切走，等到网页隐藏时仍要发出请求。
  const hiddenRequest = nextRequest()
  await tap('右转')
  await hidden(true)
  assert.equal((await hiddenRequest).postDataJSON().yaw, 30)
  await hidden(false)
  await tap('取消生成')
  await visible('已取消生成')
  await page.waitForTimeout(700)
  assert.equal(requests.length, sent + 1, '主动取消后不能自动重新排队')
  const resumed = nextRequest()
  await tap('重新生成')
  assert.equal((await resumed).postDataJSON().yaw, 30)
  await bar.waitFor()
  await tap('返回')
  await visible('试穿图正在生成')
  await tap('取消生成')
  await page.getByText('试穿图正在生成').waitFor({ state: 'hidden' })

  // 重新提交后在后台清空本机资料。迟到的结果不允许重新出现在提示条。
  await tap('试穿这套')
  await shown(fresh)
  const inFlight = nextRequest()
  await tap('右转')
  assert.equal((await inFlight).postDataJSON().yaw, 30)
  await tap('返回')
  await tap('我的')
  await visible('试穿图正在生成')
  await tap('清空本机资料')
  assert.equal(clearCount, 0)
  const cleared = page.waitForResponse(origin + '/api/local-cache/clear')
  await tap('确认删除')
  assert.ok((await cleared).ok())
  assert.equal(clearCount, 1)
  clearing.resolve()
  await page.waitForTimeout(300)
  assert.equal(await page.getByRole('button', { name: '返回试衣间' }).count(), 0)
  const uncached = await change('试穿这套', 0)
  await shown(uncached)
  assert.equal(requests.length, sent + 4, '清空资料后再次进入应重新生成')
  for (const body of requests) inspectGuide(body)
  assert.deepEqual(errors, [])
  console.log(
    '本机试穿、正侧背、过期隔离、换装、近景、切后台、跨页排队、恢复机位、手动重生与清空验证通过',
  )
} finally {
  stalledProgress.resolve()
  stale.resolve()
  latest.resolve()
  redraw.resolve()
  staleRedraw.resolve()
  upperPending.resolve()
  clearing.resolve()
  await browser?.close()
  server.kill()
}
