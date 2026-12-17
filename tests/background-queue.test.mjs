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
const waiting = [200, { stage: 'waiting', step: 0, total: 0, queued: true }]
const json = (value) => Buffer.from(JSON.stringify(value))

// 请求和响应均使用内存流，不连接实际推理端口。flush 让本轮 429 的响应体读取完成。
function setup(t) {
  const env = process.env
  process.env = { ...env, DAYI_LOCAL_AI: '1' }
  t.after(() => {
    process.env = env
  })
  const local = { response: busy, calls: [] }
  t.mock.method(http, 'request', (options, reply) => {
    const request = new EventEmitter()
    request.end = (body) => {
      local.calls.push({ ...options, body })
      const [statusCode, data] =
        options.path === '/cache/clear' ? [200, { cleared: true }] : local.response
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
  return { local, api, submit, progress, clear }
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

test('已有推理时不反复上传引导图，空闲后按排队顺序继续', { timeout: 8000 }, async (t) => {
  const { local, submit, progress } = setup(t)
  const stream = new PassThrough()
  local.response = [200, stream]
  const first = submit()
  await flush()
  local.response = busy
  const b = 'b'.repeat(32)
  const c = 'c'.repeat(32)
  const second = submit(b)
  await flush()
  const third = submit(c)
  await flush()
  local.response = success
  await delay(1350)
  assert.deepEqual(await progress(b), waiting)
  assert.deepEqual(await progress(c), waiting)
  assert.equal(local.calls.length, 3)
  stream.end(json(success[1]))
  for (const response of await Promise.all([first, second, third]))
    assert.deepEqual(response, success)
  assert.deepEqual(
    local.calls.map((call) => call.headers['X-Dayi-Job']),
    [job, b, c, b, c],
  )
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
    assert.equal(local.calls.length, 4)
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
    assert.equal(local.calls.filter((call) => call.path === '/refine').length, 5)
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
