import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'
import test from 'node:test'
import { encode } from 'fast-png'
import { route } from '../service/tryon.mjs'

const request = http.request
const width = 640
const height = 960
const data = new Uint8Array(width * height * 4).fill(224)
const guide =
  'data:image/png;base64,' + Buffer.from(encode({ width, height, data })).toString('base64')
const headBytes = Buffer.from(encode({ width: 512, height: 512, data: data.slice(0, 512 * 512 * 4) }))
const headGuide = 'data:image/png;base64,' + headBytes.toString('base64')
const input = {
  guide,
  yaw: 90,
  tilt: 0.035,
  model: '女模',
  items: [{ slot: '上衣', asset: 0, color: '米白', fabric: '纯棉' }, { slot: '下装' }],
  framing: 'full',
  strength: 'natural',
}
const result = { image: guide, seconds: 1.8 }
const job = '01ab23cd45ef678901ab23cd45ef6789'
const progressPath = '/api/local-progress?id=' + job

async function listen(t, callback) {
  const server = http.createServer(callback)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return server
}

// 使用两个临时回环端口模拟网页和推理服务，既不占用实际推理端口，也不触发本机出图。
async function setup(t) {
  const previous = process.env
  process.env = { ...previous }
  delete process.env.DAYI_LOCAL_AI
  t.after(() => {
    process.env = previous
  })
  const calls = []
  const local = { health: 'ready', status: 200, body: result }
  const backend = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    calls.push({ method: req.method, path: req.url, headers: req.headers, body })
    if (req.url === '/health')
      return res.end(JSON.stringify({ status: local.health, model: '模拟模型' }))
    if (local.pending) {
      res.once('close', () => local.closed.resolve())
      local.pending.resolve()
      return
    }
    res.writeHead(local.status, local.status === 302 ? { Location: '/other' } : {})
    res.end(JSON.stringify(local.body))
  })
  const backendPort = backend.address().port
  const forward = t.mock.method(http, 'request', (options, callback) => {
    assert.equal(options.hostname, '127.0.0.1')
    assert.equal(options.port, 4181)
    assert.equal(options.agent, false)
    return request({ ...options, port: backendPort }, callback)
  })
  const site = await listen(t, (req, res) =>
    route(req, res, new URL(req.url, 'http://localhost'), site.address().port),
  )
  const port = site.address().port
  const api = (path, payload, headers = {}, signal) =>
    new Promise((resolve, reject) => {
      const requestBody = payload && JSON.stringify(payload)
      const options = {
        hostname: '127.0.0.1',
        agent: false,
        port,
        path,
        signal,
        method: payload ? 'POST' : 'GET',
        headers: payload
          ? {
              'Content-Type': 'application/json',
              Origin: 'http://127.0.0.1:' + port,
              Cookie: 'fake=1',
              ...headers,
            }
          : headers,
      }
      const req = request(options, async (res) => {
        const bytes = []
        for await (const chunk of res) bytes.push(chunk)
        resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(bytes).toString()) })
      })
      req.on('error', reject)
      req.end(requestBody)
    })
  const post = (payload = input, headers, signal) =>
    api('/api/local-refine', payload, headers, signal)
  const health = () => api('/api/capabilities')
  return { api, post, health, local, calls, backend, forward }
}

test('本机能力检查区分就绪、启动、失败和禁用，旧上传入口始终关闭', async (t) => {
  const { api, health, post, local, calls, forward } = await setup(t)
  for (const state of ['ready', 'starting', 'failed']) {
    local.health = state
    assert.deepEqual(await health(), {
      status: 200,
      body: {
        tryOn: false,
        localAI: state === 'ready',
        localState: state === 'failed' ? 'unavailable' : state,
      },
    })
  }
  assert.ok(calls.every((c) => c.method === 'GET' && c.path === '/health'))
  assert.equal((await api('/api/try-on', { portrait: guide })).status, 404)
  process.env.DAYI_LOCAL_AI = '0'
  assert.equal((await health()).body.localState, 'unavailable')
  assert.equal((await post()).status, 503)
  assert.equal(forward.mock.callCount(), 3)
})

test('只直连本机，按原视角转发白名单字段与错误，不透传 Cookie 或重定向', async (t) => {
  const { post, local, calls } = await setup(t)
  const upper = { ...input, yaw: 359, model: '男模', framing: 'upper', strength: 'faithful' }
  for (const body of [input, upper]) {
    assert.deepEqual(await post(body), { status: 200, body: result })
    const call = calls.at(-1)
    assert.equal(call.path, '/refine')
    assert.equal(call.method, 'POST')
    assert.equal(call.headers['x-dayi-local'], '1')
    assert.equal(call.headers['x-dayi-job'], undefined)
    assert.equal(call.headers.cookie, undefined)
    assert.equal(Number(call.headers['content-length']), Buffer.byteLength(JSON.stringify(body)))
    assert.deepEqual(call.body, body)
  }
  local.status = 429
  local.body = { error: 'busy' }
  assert.deepEqual(await post(), { status: 429, body: { error: 'busy' } })
  local.status = 200
  local.body = { image: 'https://example.invalid/photo', seconds: 1 }
  assert.equal((await post()).status, 502)
  local.status = 302
  assert.equal((await post()).status, 503)
  assert.equal(calls.length, 5)
})

test('快速档透传任务编号，仅公开布尔型的本机缓存命中标记', async (t) => {
  const { post, local, calls } = await setup(t)
  const body = { ...input, strength: 'fast' }
  for (const cached of [true, false, 'false']) {
    local.body = { ...result, cached, other: '不公开' }
    const reply = await post(body, { 'X-Dayi-Job': job })
    assert.equal(reply.status, 200)
    assert.deepEqual(reply.body, typeof cached === 'boolean' ? { ...result, cached } : result)
    const call = calls.at(-1)
    assert.equal(call.path, '/refine')
    assert.equal(call.headers['x-dayi-local'], '1')
    assert.equal(call.headers['x-dayi-job'], job)
    assert.deepEqual(call.body, body)
  }
})

test('手动重生和本人脸模只透传布尔开关，普通请求不增加新字段', async (t) => {
  const { post, calls, local } = await setup(t)
  local.body = { ...result, cached: false }
  for (const body of [
    input,
    { ...input, regenerate: true },
    { ...input, regenerate: false },
    { ...input, personal: true },
    { ...input, personal: false, regenerate: true },
  ]) {
    assert.deepEqual(await post(body), { status: 200, body: local.body })
    assert.deepEqual(calls.at(-1).body, body)
  }
  for (const regenerate of [1, null, 'false', {}]) {
    assert.equal((await post({ ...input, regenerate })).status, 400)
    assert.equal((await post({ ...input, personal: regenerate })).status, 400)
  }
  assert.equal(calls.length, 5)
})

test('头部近景与预设可选，正面、斜面和两侧都透传，旧版和背面不要求近景', async (t) => {
  const { post, calls } = await setup(t)
  for (const body of [
    { ...input, yaw: 0, headGuide },
    { ...input, yaw: 105, model: '男模', styled: true, headGuide },
    { ...input, yaw: 255, framing: 'upper', personal: false, styled: false, headGuide },
    { ...input, yaw: 180, styled: true },
    { ...input, yaw: 90 },
  ]) {
    assert.equal((await post(body)).status, 200)
    assert.deepEqual(calls.at(-1).body, body)
  }
})

test('拒绝本人模式与预设或近景混用，拒绝背面近景和损坏的 PNG', async (t) => {
  const { post, forward } = await setup(t)
  const damaged = Buffer.from(headBytes)
  damaged[32] ^= 1 // IHDR CRC
  const gray = encode({ width: 512, height: 512, channels: 1, data: data.slice(0, 512 * 512) })
  for (const invalid of [
    { personal: true, headGuide },
    { personal: true, styled: true },
    { styled: 'true' },
    { styled: null },
    { styled: 1 },
    { headGuide, yaw: 106 },
    { headGuide, yaw: 254 },
    { headGuide: guide },
    { headGuide: null },
    { headGuide: false },
    { headGuide: 'data:image/png;base64,' + damaged.toString('base64') },
    { headGuide: 'data:image/png;base64,' + Buffer.from(gray).toString('base64') },
    { headGuide: headGuide.replace('image/png', 'image/jpeg') },
    { headGuide: headGuide.slice(0, -4) },
    { headGuide: headGuide + '=' },
    { headGuide: 'https://example.invalid/photo.png' },
  ]) assert.equal((await post({ ...input, ...invalid })).status, 400)
  assert.equal(forward.mock.callCount(), 0)
})

test('清空本机成图仅允许同源 POST 空对象，转发到固定地址且核对返回结果', async (t) => {
  const { api, local, calls } = await setup(t)
  const path = '/api/local-cache/clear'
  assert.equal((await api(path)).status, 405)
  assert.equal((await api(path, {}, { Origin: 'null' })).status, 403)
  assert.equal((await api(path, {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await api(path, {}, { 'Content-Type': 'text/plain' })).status, 403)
  assert.equal((await api(path, { all: true })).status, 400)
  assert.equal((await api(path + '?id=1', {})).status, 400)
  assert.equal((await api(path, { id: 'a'.repeat(128) })).status, 413)
  assert.equal(calls.length, 0)
  local.body = { cleared: true, internal: 4 }
  assert.deepEqual(await api(path, {}), { status: 200, body: { cleared: true } })
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].path, '/cache/clear')
  assert.equal(calls[0].headers['x-dayi-local'], '1')
  assert.equal(calls[0].headers.cookie, undefined)
  assert.deepEqual(calls[0].body, {})
  local.body = { cleared: 'true' }
  assert.equal((await api(path, {})).status, 502)
  process.env.DAYI_LOCAL_AI = '0'
  assert.equal((await api(path, { all: true })).status, 400)
  assert.deepEqual(await api(path, {}), { status: 200, body: { cleared: false, disabled: true } })
  assert.equal(calls.length, 2)
})

test('本机进度查询只发送任务编号，不转发其他请求头或返回额外数据', async (t) => {
  const { api, local, calls } = await setup(t)
  for (const stage of ['waiting', 'identity', 'encoding', 'denoising', 'decoding', 'finishing']) {
    const status = { stage, step: stage === 'waiting' ? 0 : 1, total: stage === 'waiting' ? 0 : 2 }
    local.body = { ...status, image: '不公开' }
    const reply = await api(progressPath, undefined, {
      'Sec-Fetch-Site': 'same-origin',
      'X-Dayi-Job': 'ignored',
      Cookie: 'fake=1',
    })
    assert.deepEqual(reply, { status: 200, body: status })
    const call = calls.at(-1)
    assert.equal(call.method, 'GET')
    assert.equal(call.path, '/progress?id=' + job)
    assert.equal(call.headers['x-dayi-local'], '1')
    assert.equal(call.headers['x-dayi-job'], undefined)
    assert.equal(call.headers.cookie, undefined)
    assert.equal(call.body, undefined)
  }
  local.status = 404
  local.body = { error: 'unknown' }
  assert.deepEqual(await api(progressPath), { status: 404, body: { error: 'unknown' } })
  local.status = 200
  for (const invalid of [{ stage: 'unknown' }, { step: -1 }, { step: 5 }, { total: '3' }]) {
    local.body = { stage: 'denoising', step: 1, total: 3, ...invalid }
    assert.equal((await api(progressPath)).status, 502)
  }
})

test('拒绝非法任务编号、重复查询参数和跨站进度查询，禁用时不联系推理服务', async (t) => {
  const { api, post, forward } = await setup(t)
  for (const id of ['', job.toUpperCase(), job.slice(1), job + '0', 'g'.repeat(32)]) {
    assert.equal((await post(input, { 'X-Dayi-Job': id })).status, 400)
    assert.equal((await api('/api/local-progress?id=' + id)).status, 400)
  }
  for (const path of [
    '/api/local-progress',
    progressPath + '&id=' + job,
    progressPath + '&photo=1',
  ])
    assert.equal((await api(path)).status, 400)
  assert.equal((await api(progressPath, input)).status, 405)
  for (const headers of [
    { Host: 'example.invalid' },
    { Origin: 'https://example.invalid' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ])
    assert.equal((await api(progressPath, undefined, headers)).status, 403)
  process.env.DAYI_LOCAL_AI = '0'
  assert.equal((await api(progressPath)).status, 503)
  assert.equal(forward.mock.callCount(), 0)
})

test('进度查询快速超时并断开推理服务连接', { timeout: 5000 }, async (t) => {
  const { api, local } = await setup(t)
  local.pending = Promise.withResolvers()
  local.closed = Promise.withResolvers()
  assert.deepEqual(await api(progressPath), { status: 504, body: { error: 'timeout' } })
  await local.closed.promise
})

test('拒绝跨域、照片字段、错误尺寸、错误类别与超大请求', async (t) => {
  const { api, post, forward } = await setup(t)
  assert.equal((await api('/api/capabilities', undefined, { Host: 'example.invalid' })).status, 403)
  for (const headers of [
    { Origin: 'null' },
    { Origin: 'https://example.invalid' },
    { 'Content-Type': 'text/plain' },
  ])
    assert.equal((await post(input, headers)).status, 403)
  const small = encode({ width: 384, height: 576, data: data.slice(0, 384 * 576 * 4) })
  for (const invalid of [
    { tilt: '0.035' },
    { tilt: 0.361 },
    { tilt: null },
    { portrait: guide },
    { photo: guide },
    { items: [{ slot: '上衣', photo: guide }] },
    { items: [{ slot: '上衣', asset: 16 }] },
    { items: [{ slot: '上衣', color: 'data:image/png;base64,YQ==' }] },
    { items: [{ slot: '袜子' }] },
    { items: [] },
    { guide: 'data:image/png;base64,' + Buffer.from(small).toString('base64') },
    { guide: guide.slice(0, -8) },
    { model: '白模' },
    { yaw: 360 },
    { yaw: -1 },
    { yaw: 1.5 },
    { strength: 0.5 },
    { framing: 'face' },
  ])
    assert.equal((await post({ ...input, ...invalid })).status, 400)
  assert.equal((await post({ guide: 'A'.repeat(3_600_000) })).status, 413)
  assert.equal(forward.mock.callCount(), 0)
})

test('本机服务离线只报告不可用', async (t) => {
  const { health, post, backend, forward } = await setup(t)
  backend.close()
  await once(backend, 'close')
  assert.equal((await health()).body.localState, 'unavailable')
  assert.deepEqual(await post(), { status: 503, body: { error: 'unavailable' } })
  assert.equal(forward.mock.callCount(), 2)
})

test('浏览器取消生成会同时断开本机推理连接', { timeout: 5000 }, async (t) => {
  const { post, local } = await setup(t)
  local.pending = Promise.withResolvers()
  local.closed = Promise.withResolvers()
  const ac = new AbortController()
  const result = post(input, {}, ac.signal)
  await local.pending.promise
  ac.abort()
  await assert.rejects(result, { name: 'AbortError' })
  await local.closed.promise
})
