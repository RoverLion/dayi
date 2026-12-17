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
  // 两张测试头像均取自项目的合成模特图集，走实际选图和本机人脸检测流程。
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

  function changedPixels(a, b, left, right, top, bottom) {
    assert.equal(a.width, b.width)
    assert.equal(a.height, b.height)
    let count = 0
    for (let y = Math.round(a.height * top); y < a.height * bottom; y++) {
      for (let x = Math.round(a.width * left); x < a.width * right; x++) {
        const pixel = y * a.width + x
        for (let c = 0; c < 3; c++) {
          if (Math.abs(a.data[pixel * a.channels + c] - b.data[pixel * b.channels + c]) > 4) {
            count++
            break
          }
        }
      }
    }
    return count
  }

  async function claySide(tag) {
    await tap('白模')
    await see('白模为光面人台，切回女模或男模查看脸型和发型。')
    await see('基础白模')
    await see('90°')
    return capture(tag)
  }

  async function compareSide(mode, tag) {
    // 保持同一发型和机位，避免发束变化被误判为照片已改变五官。
    await tap('原发型')
    await see('发型 · 原发型')
    await see('脸型 · 照片轮廓')
    await tap('侧面')
    await see('90°')
    await see('本人脸模')
    const mine = await capture(tag + '-side')
    const clayTag = mode === '女模' ? 'clay' : 'male-clay'
    const clay = await claySide(clayTag)

    // 从真人页切换对比模式，白模页只展示光面人台，不依赖脸型编辑控件。
    await tap(mode)
    await see('本人脸模')
    await tap('对比默认脸模')
    await see('默认脸模')
    await see('90°')
    const base = await capture(tag + '-side-default')
    const plain = await claySide(clayTag + '-default')

    // 侧视时鼻尖朝右。只检查眼鼻、嘴和下巴，避开头发、衣领和浮动按钮。
    const face = changedPixels(mine, base, 0.56, 0.84, 0.39, 0.71)
    const mannequin = changedPixels(clay, plain, 0.22, 0.84, 0.18, 0.74)
    assert.ok(face > 100, mode + '本人侧脸与默认五官没有明显差异，变化像素 ' + face)
    assert.equal(mannequin, 0, mode + '切换本人脸模后改变了光面白模')

    await tap(mode)
    await see('默认脸模')
    await tap('切回本人脸模')
    await see('本人脸模')
    await tap('正面')
    await see('0°')
    return { face, mannequin }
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
  const female = await compareSide('女模', 'female')
  await see('脸型 · 照片轮廓')
  await tap('圆脸')
  await tap('盘发')
  await see('脸型 · 圆脸')
  await see('发型 · 盘发')
  await tap('照片轮廓')
  await see('发型 · 盘发')
  await capture('female')
  await page.screenshot({ path: 'screenshots/portrait-room-phone.png' })
  await tap('男模')
  await fit('男模')
  const male = await compareSide('男模', 'male')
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
    '照片建脸、男女侧脸对比、光面白模独立、移除、机位恢复和刷新清理通过',
    { female, male },
  )
} finally {
  await browser?.close()
  server.kill()
}
