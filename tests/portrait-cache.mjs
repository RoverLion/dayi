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
    assert.equal(messages.at(-1).personal, undefined)
    assert.equal(messages.at(-1).styled, true)
    assert.ok(messages.at(-1).headGuide?.startsWith('data:image/png;base64,'))
    if (status === 3 && shape === '鹅蛋脸') await see('复用本机成图')
  }
  assert.equal(new Set(messages.slice(start).map((m) => m.guide)).size, 3)
  assert.equal(new Set(messages.slice(start).map((m) => m.headGuide)).size, 3)
  assert.deepEqual(errors, [])
  console.log('三套不同引导图，各触发一次真实精渲，返回同一组合复用成图')

  const { existsSync, readFileSync } = await import('node:fs')
  const detector = [
    'face_landmarker.task',
    'vision_bundle.mjs',
    'vision_wasm_internal.js',
    'vision_wasm_internal.wasm',
    'vision_wasm_nosimd_internal.js',
    'vision_wasm_nosimd_internal.wasm',
  ]
  if (detector.every((file) => existsSync('.local-ai/face/' + file))) {
    // 与 portrait-room 一样，只在内存中取项目合成图集左半边的女模。
    const { decode, encode } = await import('fast-png')
    const { width, height, channels, data } = decode(readFileSync('assets/figure/portrait.png'))
    const row = (width * channels) / 2
    const pixels = Buffer.alloc(row * height)
    for (let y = 0; y < height; y++) {
      const offset = 2 * y * row
      pixels.set(data.subarray(offset, offset + row), y * row)
    }
    const finishAndCheck = async (personal) => {
      const before = messages.length
      await tap('完成')
      await see('本机 AI · 0°')
      assert.ok(messages.length > before, '变更脸模后应重新请求试穿图')
      for (const body of messages.slice(before)) {
        assert.equal(body.personal, personal ? true : undefined)
        assert.equal(body.styled, undefined)
        if (personal) assert.equal(body.headGuide, undefined)
        else assert.ok(body.headGuide?.startsWith('data:image/png;base64,'))
      }
      return messages.at(-1).guide
    }
    await tap('照片建脸')
    const chooser = page.waitForEvent('filechooser')
    await tap('用本人照片生成脸模')
    await (await chooser).setFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(encode({ width: width / 2, height, channels, data: pixels })),
    })
    await see('已拟合本人脸模 · 女模')
    const fitted = await finishAndCheck(true)
    await tap('照片建脸')
    await tap('盘发')
    await see('发型 · 盘发')
    await see('已拟合本人脸模 · 女模')
    const restyled = await finishAndCheck(true)
    assert.notEqual(restyled, fitted, '本人脸模换发型后应重拍主图')
    await tap('照片建脸')
    await tap('移除脸模')
    await see('脸型 · 原脸型')
    await see('发型 · 原发型')
    await finishAndCheck(false)
    assert.deepEqual(errors, [])
    console.log('照片拟合和换发型仅提交本人主图，移除后恢复默认近景')
  } else console.log('未安装本机人脸检测器，跳过照片拟合回归')
} finally {
  await browser?.close()
  server.kill()
}
