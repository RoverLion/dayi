import { chromium } from 'playwright-core'
import { decode } from 'fast-png'
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const port = 4398
const baseline = process.argv.includes('--baseline')
const server = spawn(process.execPath, ['service/preview.mjs'], {
  env: { ...process.env, PORT: String(port), DAYI_LOCAL_AI: '0' },
  stdio: 'inherit',
})
let browser
const folder = 'screenshots'
mkdirSync(folder, { recursive: true })
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    // 固定软件光栅器，避免不同显卡的末位取整影响下方逐字节复位检查。
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 1240, height: 880 },
    deviceScaleFactor: 2,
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
  const frames = {}
  async function frame(tag) {
    await page.getByText('3D 精渲', { exact: true }).waitFor()
    await page.getByText('换装中…').waitFor({ state: 'hidden' })
    const path = folder + '/skin-' + (baseline ? 'before-' : 'after-') + tag + '.png'
    if (baseline && existsSync(path)) throw Error('已有肤色基准截图 ' + path)
    frames[tag] = decode(await canvas.screenshot({ path, scale: 'css' }))
  }
  await tap('试穿这套')
  await tap('穿上海魂条纹短袖')
  await tap('看上身')
  await frame('female')
  await tap('男模')
  await frame('male')
  await tap('女模')
  await tap('连衣裙')
  await tap('穿上泡泡袖长裙')
  await frame('dress')
  await tap('右转')
  await frame('turn')
  await tap('侧面')
  await frame('side')
  await tap('正面')
  await frame('return')
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  assert.ok(Buffer.compare(frames.return.data, frames.dress.data) === 0, '同机位的皮肤纹理应稳定')
  for (const name of ['female', 'male', 'dress']) {
    const shot = frames[name],
      male = name === 'male'
    const cheek = region(shot, [
      [234, 125],
      [282, 125],
    ])
    const neck = region(shot, [
      [245, 193],
      [268, 193],
    ])
    // 裙装与短袖的手臂位置不同，避开袖口投影和手臂边缘。
    const arm = region(
      shot,
      name === 'dress'
        ? [
            [110, 400],
            [386, 400],
          ]
        : male
          ? [
              [115, 379],
              [397, 373],
            ]
          : [
              [124, 379],
              [385, 373],
            ],
    )
    const forearm = region(
      shot,
      name === 'dress'
        ? [
            [103, 472],
            [394, 472],
          ]
        : male
          ? [
              [111, 472],
              [397, 472],
            ]
          : [
              [116, 472],
              [389, 472],
            ],
    )
    const zones = { cheek, neck, arm, forearm }
    if (name === 'dress')
      zones.chest = region(shot, [
        [245, 244], // 避开女模左肩长发及其投影
        [279, 244],
      ])
    if (!baseline)
      for (const [site, z] of Object.entries(zones)) {
        const area = name + ' ' + site
        assert.ok(Math.abs(z.yellow - cheek.yellow) < 9, area + ' 和脸部色偏过大')
        assert.ok(Math.abs(z.rgb[1] - cheek.rgb[1]) < 42, area + ' 和脸部曝光差过大')
        assert.ok(
          z.detail > cheek.detail * 0.5 && z.detail < cheek.detail * 2.1,
          area + ' 和脸部的纹理强度不一致',
        )
      }
    console.log(
      name,
      Object.entries(zones)
        .map(
          ([k, z]) =>
            k +
            ' ' +
            z.rgb.join('/') +
            ' GB ' +
            z.yellow.toFixed(1) +
            ' RMS ' +
            z.detail.toFixed(2),
        )
        .join('  '),
    )
  }
} finally {
  await browser?.close()
  server.kill()
}

// 取两侧皮肤区域的平均色差和相对四邻的亮度残差，区分肤色偏移与灯位造成的明暗变化。
function region(shot, centers) {
  const { width, height, channels, data } = shot
  assert.equal(width, 528)
  assert.equal(height, 628)
  const Y = (k) => data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722
  let count = 0,
    residual = 0
  const sum = [0, 0, 0]
  for (const [cx, cy] of centers) {
    for (let y = cy - 6; y <= cy + 6; y++)
      for (let x = cx - 6; x <= cx + 6; x++) {
        const k = (y * width + x) * channels
        for (let c = 0; c < 3; c++) sum[c] += data[k + c]
        const v = channels * width
        const local = (Y(k - channels) + Y(k + channels) + Y(k - v) + Y(k + v)) / 4
        residual += (Y(k) - local) ** 2
        count++
      }
  }
  return {
    rgb: sum.map((x) => Math.round(x / count)),
    yellow: (sum[1] - sum[2]) / count,
    detail: Math.sqrt(residual / count),
  }
}
