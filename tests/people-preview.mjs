import { chromium } from 'playwright-core'
import { decode } from 'fast-png'
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const port = 4397
const baseline = process.argv.includes('--baseline')
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
  stdio: 'inherit',
})
let browser
const highResolution = process.env.DAYI_DETAIL === '1'
const folder = highResolution ? 'screenshots/3x' : 'screenshots'
mkdirSync(folder, { recursive: true })
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    deviceScaleFactor: highResolution ? 3 : 2,
  })
  page.setDefaultTimeout(45000)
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
  const remote = []
  const origin = 'http://127.0.0.1:' + port
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin)
      remote.push(request.url())
    if (request.method() === 'POST') remote.push('POST ' + request.url())
  })
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  const canvas = page.locator('canvas').first()
  async function frame(tag, view) {
    await page.getByText('3D 精渲', { exact: true }).waitFor()
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    const path = folder + '/people-' + (baseline ? 'before' : 'after') + '-' + tag + '.png'
    if (baseline && existsSync(path)) throw Error('为保留最初对照，跳过写入已有文件 ' + path)
    const r = await canvas.boundingBox()
    if (view === 'body') return canvas.screenshot({ path, scale: 'css' })
    if (view === 'face' && tag.endsWith('-front'))
      await canvas.screenshot({ path: path.replace('.png', '-upper.png'), scale: 'css' })
    if (view === 'face')
      return page.screenshot({
        path,
        clip: { x: r.x + r.width / 2 - 108, y: r.y + 8, width: 216, height: 248 },
      })
    const bytes = await page.screenshot({
      path,
      clip: { x: r.x + r.width / 2 - 198, y: r.y + 135, width: 396, height: 201 },
    })
    if (!tag.startsWith('shoulder-tee')) return
    // 只取上臂和袖窿，以免把下颌、颈部和袖口以下的皮肤算成穿模。
    const { width, height, data, channels } = decode(bytes)
    // 固定斜侧机位下，取画面左肩跨过袖窿的一条深色横纹。按亮度亏损求每列中心，
    // 量相邻列间的最大高度差。坐标相对于两倍像素密度截图，兼容三倍精度复查。
    if (tag === 'shoulder-tee-turn') {
      const scale = width / 792
      let previous,
        jump = 0
      for (let x = Math.round(222 * scale); x <= Math.round(276 * scale); x++) {
        let weight = 0,
          sum = 0
        for (let y = Math.round(224 * scale); y <= Math.round(275 * scale); y++) {
          const dark = Math.max(0, 166 - data[(y * width + x) * channels + 1])
          weight += dark
          sum += dark * y
        }
        assert.ok(weight > 320 * scale, '左肩横纹在第 ' + x + ' 列中断')
        const center = sum / weight
        if (previous !== undefined) jump = Math.max(jump, Math.abs(center - previous))
        previous = center
      }
      console.log('女模斜侧 30° 左肩横纹相邻列最大落差', jump.toFixed(2), '像素')
      if (!baseline) assert.ok(jump < 2.25 * scale, '袖山和前片的横纹出现跳变')
    }
    let exposed = 0,
      navy = 0
    for (let y = Math.floor(0.39 * height); y < 0.82 * height; y++) {
      for (let x = 0; x < width; x++) {
        if (Math.abs(x / width - 0.5) < 0.18 && !tag.endsWith('side')) continue
        const i = (y * width + x) * channels
        const [red, green, blue] = [data[i], data[i + 1], data[i + 2]]
        if (red > 162 && red > green + 23 && green > blue + 9) exposed++
        if (blue > red + 10 && green < 135) navy++
      }
    }
    assert.ok(navy > width * height * 0.004, tag + ' 未检测到条纹')
    assert.ok(exposed < width * height * 0.00008, tag + ' 肩背疑似露肤像素数 ' + exposed)
  }
  await tap('试穿这套')
  await tap('穿上海魂条纹短袖')
  for (const [id, model] of [
    ['f', '女模'],
    ['m', '男模'],
  ]) {
    await tap(model)
    await frame(id + '-body', 'body')
    await tap('看上身')
    for (const [angle, face, shoulder] of [
      ['正面', 'front', ''],
      ['右转', 'turn', '-turn'],
      ['侧面', 'profile', '-side'],
      ['背面', 'back', '-back'],
    ]) {
      await tap(angle)
      await frame(id + '-' + face, 'face')
      await frame('shoulder-tee' + (id === 'm' ? '-m' : '') + shoulder, 'shoulder')
    }
    await tap('正面')
    await tap('看全身')
  }
  await tap('看上身')
  for (const [id, buttons] of [
    ['shirt', ['穿上牛津纺衬衫']],
    ['knit', ['女模', '穿上麻花针织开衫']],
    ['dress', ['连衣裙', '穿上泡泡袖长裙']],
  ]) {
    for (const item of buttons) await tap(item)
    for (const [angle, suffix] of [
      ['正面', ''],
      ['右转', '-turn'],
      ['侧面', '-side'],
      ['背面', '-back'],
    ]) {
      await tap(angle)
      await frame('shoulder-' + id + suffix, 'shoulder')
    }
    await tap('正面')
  }
  if (!baseline && existsSync(folder + '/people-before-shoulder-tee-turn.png')) {
    const compare = pathToFileURL(resolve('tests/people-compare.html'))
    if (highResolution) compare.searchParams.set('detail', '3')
    await page.goto(compare.href)
    const stage = page.locator('#stage')
    await stage.waitFor()
    await tap('更新后')
    assert.equal(await page.locator('input').inputValue(), '0')
    await page.locator('input').press('ArrowRight')
    assert.equal(await page.locator('input').inputValue(), '1')
    await tap('左右对照')
    const slider = page.locator('input')
    const box = await slider.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 })
    await page.mouse.up()
    assert.ok(Number(await slider.inputValue()) > 70)
    await tap('左右对照')
    await page.screenshot({ path: folder + '/people-compare.png', scale: 'css' })
    let pairs = 0
    for (const item of await page.locator('#item option').all()) {
      await page.locator('#item').selectOption(await item.getAttribute('value'))
      for (const view of await page.locator('#view option:enabled').all()) {
        await page.locator('#view').selectOption(await view.getAttribute('value'))
        await stage.waitFor({ timeout: 2500 })
        const [old, latest] = await page.locator('#old, #latest').evaluateAll((imgs) =>
          ['old', 'latest'].map((id) => {
            const img = imgs.find((i) => i.id === id)
            return [
              img.src.replace(/people-(before|after)-/, ''),
              img.naturalWidth,
              img.naturalHeight,
            ]
          }),
        )
        assert.deepEqual(old, latest)
        assert.ok(old[1] > 0)
        pairs++
      }
    }
    assert.equal(pairs, 26)
    assert.match(await page.locator('#old').getAttribute('src'), /people-before-m-body/)
    console.log(pairs + ' 组同机位对照图尺寸匹配，拖动和键盘切换通过')
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  console.log('男女模特全身、面部和四种上衣肩颈的正、斜、侧、背面预览通过，全程未调用生图服务')
} finally {
  await browser?.close()
  server.kill()
}
