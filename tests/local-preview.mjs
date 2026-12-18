import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { decode } from 'fast-png'
import { chromium } from 'playwright-core'

const port = 4297
const origin = 'http://127.0.0.1:' + port
const timeout = 180_000
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const listening = new Promise((resolve, reject) => {
  server.once('error', reject)
  server.once('exit', (code) => reject(Error('预览未启动，退出码 ' + code)))
  server.stdout.once('data', resolve)
})
let browser
const errors = []

function savePng(type, view, uri) {
  assert.ok(uri?.startsWith('data:image/png;base64,'), view + ' 缺少本机 PNG')
  const bytes = Buffer.from(uri.split(',')[1], 'base64')
  writeFileSync('screenshots/local-' + type + '-' + view + '.png', bytes)
  const image = decode(bytes, { checkCrc: true })
  assert.equal(image.width * 3, image.height * 2, view + ' 画幅应为 2:3')
  assert.ok([3, 4].includes(image.channels) && image.depth === 8)
  return image
}

// 对齐画幅并比较实际颜色，排除只改 PNG 压缩或透明通道后回送引导图。
function changed(guide, result) {
  for (let y = 0; y < result.height; y += 2)
    for (let x = 0; x < result.width; x += 2) {
      const gx = Math.floor((x * guide.width) / result.width)
      const gy = Math.floor((y * guide.height) / result.height)
      const a = (gy * guide.width + gx) * guide.channels
      const b = (y * result.width + x) * result.channels
      for (let c = 0; c < 3; c++) if (guide.data[a + c] !== result.data[b + c]) return true
    }
  return false
}

// 固定全身正面、默认俯仰。局部亮度分位差同时检查眼唇细节和脸颊噪声。
function checkFeatures({ width, height, channels, data }) {
  const scale = (height * 0.88) / (1 - 0.355 * (0.424 * Math.sin(0.035) - 0.005 * Math.cos(0.035)))
  const cx = width / 2 - 0.003 * scale
  const cy = height / 2 - scale * (0.424 * Math.cos(0.035) + 0.005 * Math.sin(0.035))
  const span = (x, y, w, h) => {
    const values = []
    for (let j = Math.round(cy + (y - h) * scale); j < cy + (y + h) * scale; j++)
      for (let i = Math.round(cx + (x - w) * scale); i < cx + (x + w) * scale; i++) {
        const k = (j * width + i) * channels
        values.push(0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2])
      }
    values.sort((a, b) => a - b)
    return Math.round(values[Math.floor(values.length * 0.9)] - values[Math.floor(values.length * 0.1)])
  }
  const eyes = [-0.018, 0.018].map((x) => span(x, 0.003, 0.012, 0.007))
  const lips = span(0, 0.043, 0.013, 0.007)
  const cheek = span(-0.021, 0.024, 0.007, 0.008)
  console.log('全身图双眼、嘴唇和脸颊的亮度跨度', eyes, lips, cheek)
  assert.ok(Math.min(...eyes) > 65 && lips > 45, '全身图眼睛或唇线模糊')
  assert.ok(cheek < 35, '脸颊噪声过高')
}

// 在同机位观察五官与前胸，避免复制整张成片也通过人物一致性检查。
function compareOutfits(a, b, shape = false) {
  const difference = (x0, y0, w, h) => {
    let total = 0
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) {
        const k = y * a.width + x
        for (let c = 0; c < 3; c++)
          total += Math.abs(a.data[k * a.channels + c] - b.data[k * b.channels + c])
      }
    return total / (w * h * 3)
  }
  const face = difference(161, 66, 55, 63)
  if (shape) {
    const waist = difference(72, 400, 240, 105)
    console.log('同机位改体型平均通道差值，五官', face.toFixed(2), '，腰部', waist.toFixed(2))
    assert.ok(waist > 9, '改为丰满体型后衣摆与腰节应重新生成')
    assert.ok(face < 7 && face < waist * 0.4, '改变体型时应保留五官')
    return
  }
  const torso = difference(108, 250, 166, 140)
  console.log('同机位换装平均通道差值，五官', face.toFixed(2), '，前胸', torso.toFixed(2))
  assert.ok(torso > 35, '换成酒红羊毛衫后前胸应明显不同')
  assert.ok(face < 7 && face < torso * 0.12, '同一人物换装时五官不应明显漂移')
}

try {
  await listening
  mkdirSync('screenshots', { recursive: true })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (e) => errors.push(e.message))
  // 只阻断站外请求。同源页面、能力检测和推理都走真实的预览服务。
  await page.route(
    (url) => url.origin !== origin && ['http:', 'https:'].includes(url.protocol),
    (route) => {
      errors.push('已阻止外部访问 ' + new URL(route.request().url()).origin)
      return route.abort()
    },
  )
  await page.routeWebSocket('**/*', (ws) => ws.close())
  const start = Date.now()
  while (true) {
    const response = await page.request.get(origin + '/api/capabilities', { maxRedirects: 0 })
    const state = await response.json()
    assert.equal(state.tryOn, false)
    if (state.localAI && state.localState === 'ready') break
    assert.ok(state.localState === 'starting' && Date.now() - start < timeout, '本机推理服务未就绪')
    await page.waitForTimeout(1000)
  }

  const tap = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const phases = new Map()
  const cuda = (await (await fetch('http://127.0.0.1:4181/health')).json()).device === 'CUDA'
  // CUDA 的单步可能短于网页的轮询间隔。测试进程独立采样，不改变页面的请求频率。
  async function observe(req) {
    const id = req.headers()['x-dayi-job']
    const recorded = new Set()
    phases.set(id, recorded)
    let done = false
    void req.response().then(() => { done = true }, () => { done = true })
    while (!done && !recorded.has('decoding')) {
      const response = await fetch(origin + '/api/local-progress?id=' + id)
      if (response.ok) recorded.add((await response.json()).stage)
      await delay(10)
    }
  }
  page.on('response', async (response) => {
    const url = new URL(response.url())
    if (url.pathname !== '/api/local-progress' || !response.ok()) return
    const id = url.searchParams.get('id')
    const value = await response.json().catch(() => null)
    if (value) {
      if (!phases.has(id)) phases.set(id, new Set())
      phases.get(id).add(value.stage)
    }
  })
  // 等待指定成片解码和渐显，重新生成时同一角度的标题与旧图仍会保留。
  const waitForPhoto = (url) =>
    page.waitForFunction(
      (uri) => {
        const img = Array.from(document.images).find((item) => item.src === uri)
        if (!img?.complete || !img.naturalWidth) return false
        for (let node = img.parentElement; node; node = node.parentElement) {
          if (Number(getComputedStyle(node).opacity) < 0.99) return false
        }
        return true
      },
      url,
      { timeout: 7000 },
    )
  let requests = 0
  page.on('request', (req) => {
    if (req.url() !== origin + '/api/local-refine') return
    requests++
    if (cuda) void observe(req).catch((e) => errors.push(e.message))
  })
  const capture = async (
    view,
    button,
    yaw,
    framing,
    mode = 'fast',
    top = 0,
    model = '女模',
    previous,
  ) => {
    const pending = page.waitForResponse(
      (r) =>
        r.url() === origin + '/api/local-refine' &&
        r.status() !== 429 &&
        r.request().postDataJSON().model === model,
      { timeout },
    )
    await tap(button)
    const bar = page.getByRole('progressbar', { name: '本机 AI 生图进度' })
    const seen = await Promise.race([
      pending.then(() => false),
      bar.waitFor({ state: 'visible', timeout: 7000 }).then(
        () => true,
        () => false,
      ),
    ])
    if (previous) {
      assert.ok(seen, '手动重生应显示实际进度')
      await waitForPhoto(previous.url)
      assert.equal(await page.getByRole('button', { name: '重新生成', exact: true }).count(), 0)
    }
    if (seen && view === 'front') {
      await Promise.race([
        pending,
        page
          .getByText(/^AI · 采样/)
          .waitFor({ timeout: 18000 })
          .catch(() => {}),
      ])
      if (await bar.isVisible()) await page.screenshot({ path: 'screenshots/local-progress.png' })
    }
    const response = await pending
    const req = response.request()
    assert.equal(req.method(), 'POST')
    const body = req.postDataJSON()
    assert.equal(body.yaw, yaw, view + ' 旋转角度错误')
    assert.equal(body.framing, framing, view + ' 取景错误')
    assert.equal(body.model, model)
    assert.equal(body.tilt, 0.035)
    assert.equal(body.strength, mode)
    assert.equal(body.regenerate, previous ? true : undefined, '仅手动重生应绕过成图缓存')
    assert.deepEqual(
      body.items.map((item) => item.asset).sort((a, b) => a - b),
      Array.isArray(top) ? top : [top, 4, 8],
    )
    const guide = savePng('guide', view, body.guide)
    assert.deepEqual([guide.width, guide.height], [640, 960])
    const result = await response.json()
    assert.ok(response.ok(), view + ' 推理失败 ' + response.status() + ' ' + result.error)
    assert.ok(Number.isFinite(result.seconds) && result.seconds >= 0)
    if (!result.cached) {
      assert.ok(seen, '推理时应可见进度条')
      const tracked = phases.get(req.headers()['x-dayi-job'])
      assert.ok(tracked?.has('denoising') && tracked?.has('decoding'), '未取得真实采样与解码阶段')
      console.log([...tracked].join(' → '))
    }
    const image = savePng('ai', view, result.image)
    const expected = mode === 'fast' ? (framing === 'upper' ? 384 : 448) : 512
    assert.equal(image.width, framing === 'full' ? expected * 2 : mode === 'natural' ? 768 : expected)
    if (previous) {
      assert.equal(result.cached, false, '手动重生不能直接返回首张图')
      assert.ok(changed(previous.image, image), '手动重生应改变实际成片像素')
    }
    if (view === 'front' || previous) {
      // 用原始普通请求回查，验证成功重生覆盖了旧成片，且无需再次推理。
      const again = await page.request.post(origin + '/api/local-refine', {
        data: previous?.body ?? body,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
      })
      assert.equal(again.status(), 200)
      const cached = await again.json()
      assert.equal(cached.cached, true)
      assert.ok(cached.image === result.image, '普通请求应复用最新一次成功生成的成片')
    }
    assert.ok(changed(guide, image), view + ' 返回内容与引导图相同')
    await page
      .getByText('本机 AI · ' + yaw + '°', { exact: true })
      .first()
      .waitFor()
    await waitForPhoto(result.image)
    assert.equal(await bar.count(), 0)
    await page.screenshot({ path: 'screenshots/local-page-' + view + '.png' })
    console.log(
      view,
      yaw + '°',
      framing,
      image.width + '×' + image.height,
      'seconds',
      result.seconds,
    )
    return { body, image, url: result.image }
  }

  await page.goto(origin, { waitUntil: 'networkidle' })
  const front = await capture('front', '试穿这套', 0, 'full')
  await tap('下装')
  const knit = await capture('knit-after', '穿上百褶半裙', 0, 'full', 'fast', [0, 6, 8])
  const box = await page.locator('canvas').first().boundingBox()
  await page.screenshot({ path: 'screenshots/knit-after.png', clip: box })
  checkFeatures(knit.image)
  await tap('穿上直筒西裤')
  await waitForPhoto(front.url)
  await tap('上衣')
  const upper = await capture('upper', '看上身', 0, 'upper')
  assert.ok(upper.body.guide !== front.body.guide, '上身机位需要重新取景')
  await capture('natural-upper', '自然棚拍', 0, 'upper', 'natural')
  await tap('快速预览')
  await page.getByText('复用本机成图', { exact: true }).waitFor()
  const wool = await capture('wool', '穿上圆领羊毛衫', 0, 'upper', 'fast', 2)
  assert.ok(wool.body.guide !== upper.body.guide, '换衣需要更新三维引导图')
  compareOutfits(upper.image, wool.image)
  await tap('穿上麻花针织开衫')
  await page.getByText('本机 AI · 0°', { exact: true }).first().waitFor()
  await tap('体型设置')
  await tap('丰满')
  const shaped = await capture('shaped', '应用到试衣间', 0, 'upper')
  assert.ok(shaped.body.guide !== upper.body.guide, '切换体型需要生成新的引导图')
  compareOutfits(upper.image, shaped.image, true)
  await tap('体型设置')
  await tap('默认')
  await tap('应用到试衣间')
  await page.getByText('本机 AI · 0°', { exact: true }).first().waitFor()
  await tap('看全身')
  const side = await capture('side', '侧面', 90, 'full')
  assert.ok(
    side.body.guide !== front.body.guide && side.body.guide !== upper.body.guide,
    '侧面机位应使用新的引导图',
  )
  await tap('正面')
  await tap('看上身')
  await tap('穿上牛津纺衬衫')
  const male = await capture('male', '男模', 0, 'upper', 'fast', 1, '男模')
  const maleWool = await capture('male-wool', '穿上圆领羊毛衫', 0, 'upper', 'fast', 2, '男模')
  compareOutfits(male.image, maleWool.image)

  // 女模换回羊毛衫后再切到长裙。连衣裙应替代上衣和裤子，保留鞋履。
  await tap('女模')
  await waitForPhoto(wool.url)
  await tap('连衣裙')
  const dressAssets = [8, 15]
  const dress = await capture('dress', '穿上泡泡袖长裙', 0, 'upper', 'fast', dressAssets)
  const fresh = await capture(
    'dress-regenerated',
    '重新生成',
    0,
    'upper',
    'fast',
    dressAssets,
    '女模',
    dress,
  )
  await capture('dress-side', '侧面', 90, 'upper', 'fast', dressAssets)
  const restoreDress = async (button) => {
    const before = requests
    await tap(button)
    await page.getByText('复用本机成图', { exact: true }).waitFor()
    await waitForPhoto(fresh.url)
    // 等过停稳防抖窗口，避免恢复最新成片后又自动发起推理。
    await page.waitForTimeout(1200)
    assert.equal(requests, before, '切回泡泡袖上身原机位和档位应复用重生后的成片')
  }
  await restoreDress('正面')
  await capture('dress-natural', '自然棚拍', 0, 'upper', 'natural', dressAssets)
  await restoreDress('快速预览')
  const full = await capture('dress-full', '看全身', 0, 'full', 'fast', dressAssets)
  assert.ok(full.body.guide !== dress.body.guide, '长裙全身与上身机位应使用不同引导图')
  assert.deepEqual(errors, [])
  console.log('本机真实推理、男女换装、体型、机位、泡泡袖长裙、手动重生与缓存恢复验证通过')
} finally {
  await browser?.close()
  server.kill()
}
