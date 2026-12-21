import http from 'node:http'
import { on } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { decode, encode } from 'fast-png'
import { decode as readJpeg } from 'jpeg-js'
const slots = ['上衣', '下装', '鞋履', '包袋', '外套', '连衣裙']
const validPhoto = (v, limit = 2_400_000) =>
  typeof v === 'string' &&
  v.length <= limit &&
  /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(v)
function garment(row) {
  let bytes
  if (row.photo) {
    if (!validPhoto(row.photo)) throw Error('图片格式异常')
    bytes = Buffer.from(row.photo.split(',')[1], 'base64')
    if (row.photo.startsWith('data:image/jpeg;'))
      return readJpeg(bytes, { useTArray: true, maxResolutionInMP: 1 })
  } else {
    if (!Number.isInteger(row.asset) || row.asset < 0 || row.asset > 15) throw Error('不存在的素材')
    bytes = readFileSync(new URL('../assets/c' + row.asset + '.png', import.meta.url))
  }
  if (bytes.length < 24 || bytes.readUInt32BE(16) > 1024 || bytes.readUInt32BE(20) > 1024)
    throw Error('无效尺寸')
  const decoded = decode(bytes)
  if (decoded.depth !== 8 || decoded.channels !== 4) throw Error('需要透明通道')
  return decoded
}

// 镜头引导图必须和角度来自同一帧，缺一时不回退为默认正面请求。
function checkGuide(guide, yaw) {
  if (!Number.isInteger(yaw) || yaw < 0 || yaw >= 360)
    throw Error('试穿角度必须为 0 到 359 度的整数')
  // 640×960 的 RGBA 引导帧在压缩率很低时，编码后约占 328 万字符。
  if (!validPhoto(guide, 3_500_000) || !guide.startsWith('data:image/png;base64,'))
    throw Error('需要本地 PNG 视角图')
  const encoded = guide.split(',')[1]
  const bytes = Buffer.from(encoded, 'base64')
  if (
    bytes.length < 33 ||
    bytes.toString('base64') !== encoded ||
    bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND'
  )
    throw Error('视角图不完整')
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (width < 384 || height < width || height > 1024) throw Error('视角图尺寸异常')
  const img = decode(bytes, { checkCrc: true })
  if (img.depth !== 8 || ![3, 4].includes(img.channels)) throw Error('需要彩色视角图')
  return img
}

function direction(yaw) {
  if (yaw === 0) return '正面朝向镜头'
  if (yaw === 180) return '背面朝向镜头，不露正脸'
  const side = yaw < 180 ? '右' : '左'
  const degrees = Math.min(yaw, 360 - yaw)
  if (degrees === 90) return `正侧面，面部与脚尖朝画面${side}侧`
  return `从正面向画面${side}侧转${degrees}度，呈${degrees < 90 ? '前' : '后'}侧视角`
}

// 仅供历史测试核对组图格式，网页路由不接受本人照片，也不会调用此函数。
export function buildRequest({ items, portrait, consent, guide, yaw, modelOnly = false }) {
  if (
    consent !== true ||
    typeof modelOnly !== 'boolean' ||
    (modelOnly ? portrait !== undefined : !validPhoto(portrait)) ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 5 ||
    items.some((x) => !slots.includes(x.slot))
  )
    throw Error('请确认授权、试穿模式和单品')
  const guided = modelOnly || guide !== undefined || yaw !== undefined
  if (guided) checkGuide(guide, yaw)
  const cols = items.length <= 2 ? items.length : items.length <= 4 ? 2 : 3
  const width = cols * 480,
    height = Math.ceil(items.length / cols) * 480
  const data = new Uint8Array(width * height * 3).fill(255)
  items.forEach((row, n) => {
    const img = garment(row)
    const factor = 440 / Math.max(img.width, img.height)
    const w = Math.round(img.width * factor),
      h = Math.round(img.height * factor)
    const left = (n % cols) * 480 + Math.floor((480 - w) / 2),
      top = Math.floor(n / cols) * 480 + Math.floor((480 - h) / 2)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dest = ((top + y) * width + x + left) * 3
        const src = (Math.floor(y / factor) * img.width + Math.floor(x / factor)) * 4
        const alpha = img.data[src + 3] / 255
        for (let c = 0; c < 3; c++)
          data[dest + c] = Math.round(img.data[src + c] * alpha + 255 * (1 - alpha))
      }
  })
  const board =
    'data:image/png;base64,' +
    Buffer.from(encode({ width, height, channels: 3, data })).toString('base64')
  const instruction = `将第一张图的${items
    .map((x) => x.slot)
    .join('、')}自然穿戴到第二张图的人物上。`
  const content = [{ image: board }]
  if (!modelOnly) content.push({ image: portrait })
  let text = instruction
  if (guided) {
    // 多图编辑默认沿用最后一张参考图的长宽比。
    content.push({ image: guide })
    const frame = modelOnly ? '第二张图' : '第三张图'
    text += modelOnly
      ? '以第二张图当前的三维模特为唯一人物参考，重绘成真实棚拍人物。严格保持其身体比例、轮廓、脸部特征、发型、肤色、姿态、机位、视角和取景。呈现自然皮肤纹理与发丝。'
      : '保持第二张图人物的身份、面部特征、发型、肤色和真实身材比例。第三张图仅用于匹配机位、站姿、取景和朝向。'
    text +=
      `人物${direction(yaw)}。保持左右方向，不要镜像。` +
      '保持第一张图单品的版型、颜色、织纹、纽扣和穿搭层次。领口和肩线顺应身体，腋下和袖肘自然弯折，下摆依重力垂落，保留面料厚度和合理松量。' +
      `不要复制${frame}的假人质感、畸形肢体、悬浮衣物或穿模。只输出一张浅灰背景的真人服装棚拍全身照，柔和侧光，从头到鞋完整入镜，单人居中。`
  } else {
    text +=
      '严格保留脸部、身材比例、原始动作与背景，保持单品颜色、花纹、材质和服饰层次，只返回一张真人试穿效果。'
  }
  content.push({ text })
  return {
    model: 'qwen-image-2.0-pro',
    input: { messages: [{ role: 'user', content }] },
    parameters: { n: 1, watermark: true, prompt_extend: false },
  }
}

const onlyKeys = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).every((k) => keys.includes(k))
const label = (text) =>
  text === undefined ||
  (typeof text === 'string' && text.length <= 64 && !/[:\u0000-\u001f]|\/\//.test(text))

function localInput(body) {
  if (
    !onlyKeys(body, [
      'guide',
      'headGuide',
      'yaw',
      'tilt',
      'model',
      'items',
      'framing',
      'strength',
      'regenerate',
      'personal',
      'styled',
    ])
  )
    throw Error('仅接受三维引导图与必要的穿搭信息')
  const { guide, headGuide, yaw, tilt, model, items, framing, strength, regenerate, personal, styled } =
    body
  if (
    (personal !== undefined && typeof personal !== 'boolean') ||
    (styled !== undefined && typeof styled !== 'boolean') ||
    (personal && (styled || headGuide !== undefined)) ||
    (regenerate !== undefined && typeof regenerate !== 'boolean') ||
    (tilt !== undefined && (!Number.isFinite(tilt) || Math.abs(tilt) > 0.36)) ||
    !['女模', '男模'].includes(model) ||
    !['full', 'upper'].includes(framing) ||
    !['fast', 'natural', 'faithful'].includes(strength) ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 5
  )
    throw Error('试穿参数异常')
  const garments = items.map((item) => {
    if (!onlyKeys(item, ['slot', 'asset', 'fabric', 'color'])) throw Error('不接受照片或其他字段')
    const { slot, asset, fabric, color } = item
    if (
      !slots.includes(slot) ||
      (asset !== undefined && (!Number.isInteger(asset) || asset < 0 || asset > 15)) ||
      !label(fabric) ||
      !label(color)
    )
      throw Error('单品信息异常')
    return { slot, asset, fabric, color }
  })
  const { width, height } = checkGuide(guide, yaw)
  if (width !== 640 || height !== 960) throw Error('需要 640×960 的视角图')
  if (headGuide !== undefined) {
    if (Math.min(yaw, 360 - yaw) >= 106) throw Error('背面无需头部近景')
    const head = checkGuide(headGuide, yaw)
    if (head.width !== 512 || head.height !== 512) throw Error('需要 512×512 的头部近景')
  }
  return {
    guide, headGuide, yaw, tilt, model, items: garments, framing, strength, regenerate, personal, styled,
  }
}

class BodyTooLarge extends Error {}

async function readJson(stream, maxBytes, signal) {
  const chunks = []
  let count = 0
  // 中止等待时不直接销毁浏览器套接字，以便把超时或撤销状态返回给调用方。
  for await (const [chunk] of on(stream, 'data', { signal, close: ['end', 'close'] })) {
    count += chunk.length
    if (count > maxBytes) throw new BodyTooLarge('请求或响应过大')
    chunks.push(chunk)
  }
  if (!stream.readableEnded) throw Error('请求或响应不完整')
  return JSON.parse(Buffer.concat(chunks).toString())
}

const jobId = /^[0-9a-f]{32}$/
const stages = ['waiting', 'identity', 'encoding', 'denoising', 'decoding', 'finishing']

// 固定直连本机服务，不使用环境代理、不跟随重定向、不转发 Cookie 或浏览器凭据。
function localRequest(signal, path, input, job, cacheOnly = false) {
  const body = input ? JSON.stringify(input) : undefined
  const options = {
    hostname: '127.0.0.1',
    port: 4181,
    path,
    method: input ? 'POST' : 'GET',
    headers: {
      'X-Dayi-Local': '1',
      'Content-Type': 'application/json',
      ...(job ? { 'X-Dayi-Job': job } : {}),
      ...(cacheOnly ? { 'X-Dayi-Cache-Only': '1' } : {}),
    },
    agent: false,
    signal,
  }
  return new Promise((resolve, reject) => {
    const request = http.request(options, async (response) => {
      try {
        const status = response.statusCode
        if (status >= 300 && status < 400) throw Error('拒绝重定向')
        const data = await readJson(response, input ? 8_000_000 : 4096, signal)
        resolve({ status, data })
      } catch (error) {
        response.destroy()
        reject(error)
      }
    })
    request.on('error', reject)
    request.end(body)
  })
}

// 每个请求带一张完整引导图。限制驻留数，也给同源进度查询和清空请求留出连接。
const backgroundJobs = new Map()
const maxBackground = 4
let generation = new AbortController()
let supportsCacheOnly = false
const busy = ({ status, data }) => status === 429 && data?.error === 'busy'

// 旧服务会忽略新请求头，尚未确认支持时直接排队。本人模式与强制重绘不读成图缓存。
function cacheProbe(signal, input, job) {
  if (!supportsCacheOnly || input.personal || input.regenerate)
    return { status: 429, data: { error: 'busy' } }
  return localRequest(signal, '/refine', input, job, true)
}

async function backgroundRefine(signal, input, job) {
  signal.throwIfAborted()
  if (backgroundJobs.has(job)) return { status: 409, data: { error: 'duplicate' } }
  if (backgroundJobs.size >= maxBackground) return { status: 429, data: { error: 'queue_full' } }
  // 先占据队列位置。即使查缓存的响应乱序，后续任务也不能抢到空闲的推理设备。
  const entry = { queued: backgroundJobs.size > 0 }
  backgroundJobs.set(job, entry)
  try {
    if (entry.queued) {
      const probe = await cacheProbe(signal, input, job)
      signal.throwIfAborted()
      if (!busy(probe)) return probe
      // 等待缓存响应时，前面的任务可能已经结束。
      if (backgroundJobs.keys().next().value !== job) {
        await new Promise((wake) => {
          entry.wake = wake
          signal.addEventListener('abort', wake, { once: true })
        })
        signal.removeEventListener('abort', entry.wake)
      }
    }
    let retryMs = 160
    while (true) {
      signal.throwIfAborted()
      entry.queued = false
      const response = await localRequest(signal, '/refine', input, job)
      signal.throwIfAborted()
      if (!busy(response)) return response
      // 已取消的推理可能仍在收尾，或另一预览进程占用设备。只有队首检查，忙时不重传图片。
      entry.queued = true
      while (true) {
        await delay(retryMs, undefined, { signal })
        retryMs = Math.min(1200, retryMs * 2)
        if (!supportsCacheOnly) break
        const health = await localRequest(signal, '/health')
        if (health.status !== 200 || health.data?.busy !== true) break
      }
    }
  } finally {
    const first = backgroundJobs.keys().next().value === job
    backgroundJobs.delete(job)
    if (first) backgroundJobs.values().next().value?.wake?.()
  }
}

export async function route(req, res, url, port) {
  const reply = (code, json) => {
    if (res.destroyed || res.writableEnded) return
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(json))
  }
  const host = '127.0.0.1:' + port
  const health = url.pathname === '/api/capabilities'
  const progress = url.pathname === '/api/local-progress'
  const refine = url.pathname === '/api/local-refine'
  const clear = url.pathname === '/api/local-cache/clear'
  const post = refine || clear
  if (req.headers.host !== host) return reply(403, {})
  if (!health && !progress && !post) return reply(404, {})
  if (req.method !== (post ? 'POST' : 'GET')) return reply(405, {})
  if (
    ((post || req.headers.origin !== undefined) && req.headers.origin !== 'http://' + host) ||
    ((progress || clear) &&
      req.headers['sec-fetch-site'] &&
      req.headers['sec-fetch-site'] !== 'same-origin') ||
    (post && req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
  )
    return reply(403, {})

  // 查询仅重建已校验的任务编号。旧版生成请求可以不携带任务头。
  const id = progress ? url.searchParams.get('id') : undefined
  const job = refine ? req.headers['x-dayi-job'] : undefined
  const background = refine && req.headers['x-dayi-background'] === '1'
  if (
    (progress && (url.searchParams.size !== 1 || !jobId.test(id))) ||
    (background && !job) ||
    (job !== undefined && !jobId.test(job))
  )
    return reply(400, { error: 'invalid' })

  const enabled = process.env.DAYI_LOCAL_AI !== '0'
  const closed = new AbortController()
  const timeout = AbortSignal.timeout(refine ? 300_000 : progress ? 1500 : 2500)
  // 读取请求体之前记录代次，避免清空时仍在上传的旧任务在清空后重新入队。
  const epoch = background ? generation.signal : undefined
  const signal = AbortSignal.any(epoch ? [closed.signal, timeout, epoch] : [closed.signal, timeout])
  // 浏览器在请求体发完后仍可取消。响应端关闭时终止对应的本机推理连接。
  res.once('close', () => closed.abort())
  if (health) {
    let localState = 'unavailable'
    let diagnostics
    if (enabled) {
      try {
        const { status, data } = await localRequest(signal, '/health')
        if (status === 200 && ['ready', 'starting'].includes(data.status)) localState = data.status
        supportsCacheOnly = status === 200 && typeof data?.busy === 'boolean'
        if (supportsCacheOnly) {
          const queued = [...backgroundJobs.values()].filter((entry) => entry.queued).length
          diagnostics = { busy: data.busy, queued }
        }
      } catch {
        // 推理未启动时，网页仍可直接使用三维试穿。
        supportsCacheOnly = false
      }
    }
    return reply(200, { tryOn: false, localAI: localState === 'ready', localState, ...diagnostics })
  }
  if (!enabled && !clear) return reply(503, { error: 'unavailable' })
  if (progress && backgroundJobs.get(id)?.queued)
    return reply(200, { stage: 'waiting', step: 0, total: 0, queued: true })
  let input
  if (post) {
    try {
      const body = await readJson(req, clear ? 128 : 3_600_000, signal)
      signal.throwIfAborted()
      if (clear && (url.search || !onlyKeys(body, []))) return reply(400, { error: 'invalid' })
      if (clear) {
        generation.abort()
        generation = new AbortController()
      }
      // 显式禁用推理的预览只有页面缓存，不能声称已清理另一个服务。
      if (clear && !enabled) return reply(200, { cleared: false, disabled: true })
      input = clear ? {} : localInput(body)
    } catch (error) {
      if (timeout.aborted) return reply(504, { error: 'timeout' })
      if (epoch?.aborted) return reply(409, { error: 'cancelled' })
      return reply(error instanceof BodyTooLarge ? 413 : 400, { error: 'invalid' })
    }
  }
  try {
    const path = progress ? '/progress?id=' + id : clear ? '/cache/clear' : '/refine'
    const { status, data } = background
      ? await backgroundRefine(signal, input, job)
      : refine && backgroundJobs.size
        ? await cacheProbe(signal, input, job)
        : await localRequest(signal, path, input, job)
    if (typeof data.error === 'string') return reply(status, { error: data.error })
    if (clear) {
      if (status !== 200 || data.cleared !== true) return reply(502, { error: 'failed' })
      return reply(200, { cleared: true })
    }
    if (progress) {
      const { stage, step, total } = data
      if (
        status !== 200 ||
        !stages.includes(stage) ||
        !Number.isFinite(step) ||
        !Number.isFinite(total) ||
        step < 0 ||
        step > total
      )
        return reply(502, { error: 'failed' })
      return reply(200, { stage, step, total })
    }
    if (
      status !== 200 ||
      !validPhoto(data.image, 8_000_000) ||
      !data.image.startsWith('data:image/png;base64,') ||
      !Number.isFinite(data.seconds) ||
      data.seconds < 0
    )
      return reply(502, { error: 'failed' })
    const result = { image: data.image, seconds: data.seconds }
    if (typeof data.cached === 'boolean') result.cached = data.cached
    return reply(200, result)
  } catch {
    if (timeout.aborted) return reply(504, { error: 'timeout' })
    if (epoch?.aborted) return reply(409, { error: 'cancelled' })
    return reply(503, { error: 'unavailable' })
  }
}
