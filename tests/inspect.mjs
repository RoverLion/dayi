import {shirt} from './shirt.mjs'
import {decode} from 'fast-png'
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
    await chooser.setFiles(typeof f==='string'?path.resolve(f):f)
  }
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })
  await snap('mobile')
  await tap('试穿这套')
  await expectText('3 件上身')
  await snap('tryon')
  await tap('正面')
  await tap('穿上海魂条纹短袖')
  await expectText('已穿 · 直筒西裤、皮面乐福鞋、海魂条纹短袖')
  await snap('stripe')
  await tap('背面')
  await expectText('180°')
  await snap('stripeBack')
  await tap('拍照或选图换装')
  await file('选择照片',shirt())
  await expectText('上衣 · 短袖')
  await snap('unknown')
  await page.getByLabel('单品名称').first().fill('日落短袖')
  await tap('保存并 3D 试穿')
  await expectText('已穿 · 直筒西裤、皮面乐福鞋、日落短袖')
  await tap('正面')
  await snap('newFront')
  const yellow=async()=>{
   const image=decode(await page.locator('canvas').first().screenshot())
   let n=0,minX=Infinity,maxX=0,minY=Infinity,maxY=0
   for(let i=0;i<image.data.length;i+=image.channels)
    if(image.data[i]>160&&image.data[i+1]>90&&image.data[i+2]<65){n++;const x=(i/image.channels)%image.width,y=Math.floor(i/image.channels/image.width); minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}
   if(n>120){const ratio=(maxX-minX)/(maxY-minY); console.log('圆形图案宽高比',ratio); assert.ok(ratio>.72&&ratio<1.27)}
   return n
  }
  const mark=await yellow()
  await tap('背面')
  await snap('newBack')
  const reverse=await yellow()
  console.log('胸章正反面像素',mark,reverse)
  assert.ok(mark>120 && reverse<mark*.1)
  await tap('正面')
  await tap('正面')
  await tap('拍照或选图换装')
} finally {await browser?.close();server.kill()}
