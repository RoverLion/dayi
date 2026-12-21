import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { PassThrough, Readable } from 'node:stream'
import test from 'node:test'
import { setImmediate as flush, setTimeout as delay } from 'node:timers/promises'
import { encode } from 'fast-png'
import { route } from '../service/tryon.mjs'

const png = encode({ width: 640, height: 960, data: new Uint8Array(640 * 960 * 4) })
const guide = 'data:image/png;base64,' + Buffer.from(png).toString('base64')
const input = {
  guide,
  yaw: 90,
  model: '女模',
  items: [{ slot: '上衣' }],
  framing: 'upper',
  strength: 'natural',
  regenerate: true,
}
const job = 'a'.repeat(32)
const busy = [429, { error: 'busy' }]
const success = [200, { image: guide, seconds: 1 }]
const ordinary = { ...input, regenerate: false }
const cached = [200, { image: guide, seconds: 0, cached: true }]
const waiting = [200, { stage: 'waiting', step: 0, total: 0, queued: true }]
const json = (value) => Buffer.from(JSON.stringify(value))

// 请求和响应均使用内存流，不连接实际推理端口。flush 让本轮 429 的响应体读取完成。
function setup(t) {
  const env = process.env
  process.env = { ...env, DAYI_LOCAL_AI: '1' }
  t.after(() => {
    process.env = env
  })
  const local = { response: busy, health: { status: 'ready' }, probe: busy, calls: [] }
  t.mock.method(http, 'request', (options, reply) => {
    const request = new EventEmitter()
    request.end = (body) => {
      local.calls.push({ ...options, body })
      let result = local.response
      if (options.path === '/cache/clear') result = [200, { cleared: true }]
      if (options.path === '/health') result = [200, local.health]
      if (options.headers['X-Dayi-Cache-Only'] === '1') result = local.probe
      const [statusCode, data] = result
      const response = data instanceof PassThrough ? data : Readable.from([json(data)])
      reply(Object.assign(response, { statusCode }))
    }
    return request
  })
  async function api(path, body, headers, res = new EventEmitter()) {
    const host = '127.0.0.1:4178'
    const req = body instanceof PassThrough ? body : Readable.from(body ? [json(body)] : [])
    req.method = body ? 'POST' : 'GET'
    req.headers = { host, origin: 'http://' + host, 'content-type': 'application/json', ...headers }
    let result
    res.writeHead = (code) => (result = [code])
    res.end = (value) => result.push(JSON.parse(value))
    await route(req, res, new URL(path, 'http://' + host), 4178)
    return result
  }
  const submit = (id = job, res, body = input) =>
    api('/api/local-refine', body, { 'x-dayi-job': id, 'x-dayi-background': '1' }, res)
  const progress = (id = job) => api('/api/local-progress?id=' + id)
  const clear = (body = {}) => api('/api/local-cache/clear', body)
  const health = async () => (await api('/api/capabilities'))[1]
  const sent = () => local.calls.filter((call) => call.path === '/refine')
  return { local, api, submit, progress, clear, health, sent }
}

test('后台任务只提交一次，忙时由代理按原编号、画面和时限继续重试', { timeout: 6000 }, async (t) => {
  const { local, submit, progress } = setup(t)
  const pending = submit()
  await flush()
  assert.deepEqual(await progress(), waiting)
  assert.equal(local.calls.length, 1)
  local.response = success
  assert.deepEqual(await pending, success)
  assert.equal(local.calls.length, 2)
  for (const call of local.calls) {
    assert.equal(call.path, '/refine')
    assert.equal(call.headers['X-Dayi-Job'], job)
    assert.equal(call.headers['X-Dayi-Background'], undefined)
    assert.deepEqual(JSON.parse(call.body), input)
    assert.equal(call.signal, local.calls[0].signal)
  }
  local.response = [200, { stage: 'waiting', step: 0, total: 0 }]
  assert.deepEqual(await progress(), local.response)
})

test('未开启后台、缺少任务号及其他限流原因不排队', async (t) => {
  const { local, api, submit } = setup(t)
  assert.deepEqual(await api('/api/local-refine', input, { 'x-dayi-job': job }), busy)
  assert.deepEqual(await api('/api/local-refine', input, { 'x-dayi-background': '1' }), [
    400,
    { error: 'invalid' },
  ])
  local.response = [429, { error: 'other' }]
  assert.deepEqual(await submit(), local.response)
  assert.equal(local.calls.length, 2)
})

test('新任务只探测一次缓存，已有推理结束后按入队顺序接续', { timeout: 5000 }, async (t) => {
  const { local, submit, progress, health, sent } = setup(t)
  local.health = { status: 'ready', busy: true, elapsedSeconds: 12, private: '不公开' }
  const state = { tryOn: false, localAI: true, localState: 'ready', busy: true, queued: 0 }
  assert.deepEqual(await health(), state)
  const stream = new PassThrough()
  local.response = [200, stream]
  const first = submit()
  await flush()
  local.response = success
  const b = 'b'.repeat(32)
  const c = 'c'.repeat(32)
  const second = submit(b, undefined, ordinary)
  await flush()
  const third = submit(c, undefined, ordinary)
  await flush()
  assert.deepEqual(await health(), { ...state, queued: 2 })
  local.probe = cached
  assert.deepEqual(await submit('d'.repeat(32), undefined, ordinary), cached)
  await delay(250)
  assert.deepEqual(await progress(b), waiting)
  assert.deepEqual(await progress(c), waiting)
  assert.deepEqual(sent().map((call) => call.headers['X-Dayi-Cache-Only']), [undefined, '1', '1', '1'])
  stream.end(json(success[1]))
  for (const response of await Promise.all([first, second, third]))
    assert.deepEqual(response, success)
  assert.deepEqual(
    sent().map((call) => call.headers['X-Dayi-Job']),
    [job, b, c, 'd'.repeat(32), b, c],
  )
  local.health.busy = false
  assert.deepEqual(await health(), { ...state, busy: false })
})

test('旧服务不支持缓存探测，等待者不会被后来请求抢占', { timeout: 5000 }, async (t) => {
  const { local, submit, api, progress, health, sent } = setup(t)
  local.health.busy = 'false'
  assert.deepEqual(await health(), { tryOn: false, localAI: true, localState: 'ready' })
  const first = submit()
  await flush()
  assert.deepEqual(await progress(), waiting)
  local.response = success
  const second = submit('b'.repeat(32), undefined, ordinary)
  await flush()
  assert.deepEqual(await api('/api/local-refine', ordinary), busy)
  assert.equal(sent().length, 1)
  assert.deepEqual(await Promise.all([first, second]), [success, success])
  assert.deepEqual(sent().map((call) => call.headers['X-Dayi-Job'][0]), ['a', 'a', 'b'])
})

test('外部推理忙碌时只有队首查健康状态，取消后立即释放给下一项', { timeout: 5000 }, async (t) => {
  const { local, submit, health, sent } = setup(t)
  local.health.busy = true
  await health()
  const browser = new EventEmitter()
  const first = submit(job, browser)
  await flush()
  const second = submit('b'.repeat(32))
  const third = submit('c'.repeat(32), undefined, { ...ordinary, personal: true })
  await flush()
  assert.equal((await health()).queued, 3)
  local.response = success
  await delay(250)
  assert.equal(sent().length, 1)
  assert.equal(local.calls.at(-1).path, '/health')
  local.health.busy = false
  browser.destroyed = true
  browser.emit('close')
  await first
  await flush()
  assert.equal(sent()[1].headers['X-Dayi-Job'][0], 'b')
  assert.deepEqual(await Promise.all([second, third]), [success, success])
  assert.equal((await health()).queued, 0)
})

test('缓存响应乱序、非队首取消都不会改变剩余顺序', { timeout: 5000 }, async (t) => {
  const { local, submit, health, sent } = setup(t)
  local.health.busy = true
  await health()
  const active = new PassThrough()
  const probe = new PassThrough()
  local.response = [200, active]
  local.probe = [429, probe]
  const first = submit()
  await flush()
  const second = submit('b'.repeat(32), undefined, ordinary)
  await flush()
  local.probe = busy
  const browser = new EventEmitter()
  const cancelled = submit('c'.repeat(32), browser)
  const third = submit('d'.repeat(32), undefined, ordinary)
  await flush()
  browser.destroyed = true
  browser.emit('close')
  await cancelled
  active.end(json(success[1]))
  await first
  await flush()
  assert.equal(sent().length, 3)
  local.response = success
  probe.end(json(busy[1]))
  assert.deepEqual(await Promise.all([second, third]), [success, success])
  assert.deepEqual(sent().map((call) => call.headers['X-Dayi-Job'][0]), ['a', 'b', 'd', 'b', 'd'])
})

test(
  '限制后台驻留数，断连释放名额，清空时撤销等待和上传中的旧任务',
  { timeout: 5000 },
  async (t) => {
    const { local, submit, clear, progress } = setup(t)
    const browser = new EventEmitter()
    const cancelled = submit(job, browser)
    const pending = ['b', 'c', 'd'].map((key) => submit(key.repeat(32)))
    await flush()
    assert.deepEqual(await submit(job), [409, { error: 'duplicate' }])
    assert.deepEqual(await submit('e'.repeat(32)), [429, { error: 'queue_full' }])
    assert.equal(local.calls.length, 1)
    browser.destroyed = true
    browser.emit('close')
    await cancelled
    const retry = 'e'.repeat(32)
    pending.push(submit(retry))
    await flush()
    assert.deepEqual(await clear({ invalid: true }), [400, { error: 'invalid' }])
    assert.deepEqual(await progress(retry), waiting)
    const uploading = new PassThrough()
    pending.push(submit(job, undefined, uploading))
    assert.deepEqual(await clear(), [200, { cleared: true }])
    uploading.end(json(input))
    for (const response of await Promise.all(pending))
      assert.deepEqual(response, [409, { error: 'cancelled' }])
    assert.equal(local.calls.filter((call) => call.path === '/refine').length, 2)
    local.response = success
    assert.deepEqual(await submit(), success)
  },
)

test('排队阶段同样受 300 秒总时限约束，超时后释放任务编号', async (t) => {
  const { submit, local } = setup(t)
  const timeout = new AbortController()
  const timer = t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const pending = submit()
  await flush()
  assert.deepEqual(timer.mock.calls[0].arguments, [300_000])
  timeout.abort()
  assert.deepEqual(await pending, [504, { error: 'timeout' }])
  timer.mock.restore()
  local.response = success
  assert.deepEqual(await submit(), success)
})

test('上传期间超时无需等请求体结束，不联系推理服务或占用名额', { timeout: 2000 }, async (t) => {
  const { submit, local } = setup(t)
  const timeout = new AbortController()
  const timer = t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const stream = new PassThrough()
  const pending = submit(job, undefined, stream)
  stream.write('{')
  await flush()
  timeout.abort()
  assert.deepEqual(await pending, [504, { error: 'timeout' }])
  stream.end('}')
  assert.equal(local.calls.length, 0)
  timer.mock.restore()
  local.response = success
  assert.deepEqual(await submit(), success)
})
