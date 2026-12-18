import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { cachedPhoto, keepPhoto } from '../src/studioCache.ts'
import {
  cancelStudio,
  enterStudio,
  leaveStudio,
  resetStudio,
  startStudio,
  stopStudio,
  studioTask,
} from '../src/studioJobs.ts'

afterEach(resetStudio)
const url = 'data:image/png;base64,AA=='
const success = () => Response.json({ image: url, seconds: 12 })
const start = (force = false) => startStudio('view', 'room', 30, () => '{}', force)

test('离开和再次进入共享原任务及其起始时间，完成后直接使用缓存', async (t) => {
  const response = Promise.withResolvers()
  const send = t.mock.method(globalThis, 'fetch', () => response.promise)
  start()
  const { job } = studioTask()
  leaveStudio()
  assert.equal(studioTask().background, true)
  enterStudio('view')
  start()
  start(true)
  assert.equal(studioTask().job, job)
  assert.equal(send.mock.calls[0].arguments[1].signal.aborted, false)
  leaveStudio()
  response.resolve(success())
  await flush()
  assert.equal(studioTask().phase, 'done')
  assert.equal(studioTask().background, true)
  enterStudio('view')
  assert.equal(studioTask().background, false)
  assert.equal(cachedPhoto('view').id, job.id)
  leaveStudio()
  start()
  assert.equal(send.mock.callCount(), 1)
})

test('关闭精渲、取消后台任务或切换机位后不接收迟到的响应', async (t) => {
  for (const stop of [() => enterStudio(undefined), cancelStudio, () => enterStudio('other')]) {
    const pending = Promise.withResolvers()
    const send = t.mock.method(globalThis, 'fetch', () => pending.promise)
    start()
    leaveStudio()
    stop()
    assert.ok(send.mock.calls[0].arguments[1].signal.aborted)
    pending.resolve(success())
    await flush()
    assert.equal(cachedPhoto('view'), undefined)
    assert.equal(studioTask(), undefined)
    send.mock.restore()
  }
})

test('清除脸模或本机资料后，后台重绘即使已开始解码也不能回填', async (t) => {
  keepPhoto('view', { id: 'before', url, title: '原图', seconds: 1 })
  const decoding = Promise.withResolvers()
  const release = Promise.withResolvers()
  class Image {
    decode() {
      decoding.resolve()
      return release.promise
    }
  }
  Object.defineProperty(globalThis, 'Image', { value: Image, configurable: true })
  t.after(() => { delete globalThis.Image })
  t.mock.method(globalThis, 'fetch', async () => success())
  start(true)
  leaveStudio()
  await decoding.promise
  resetStudio()
  release.resolve()
  await flush()
  assert.equal(cachedPhoto('view'), undefined)
  assert.equal(studioTask(), undefined)
})

test('兼容旧服务的退避期间离开仍能继续，同一编号只取图一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  const send = t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? Response.json({ error: 'busy' }, { status: 429 }) : success(),
  )
  const capture = t.mock.fn(() => 'scene')
  startStudio('view', 'room', 30, capture, false)
  leaveStudio()
  await flush()
  assert.equal(studioTask().job.queued, true)
  t.mock.timers.tick(1200)
  await flush()
  assert.equal(studioTask().phase, 'done')
  assert.equal(capture.mock.callCount(), 1)
  assert.equal(send.mock.callCount(), 2)
  const [first, second] = send.mock.calls.map((call) => call.arguments[1])
  assert.equal(second.headers['X-Dayi-Job'], first.headers['X-Dayi-Job'])
  assert.equal(second.body, first.body)
})

test('取消当前生成后不再接收回包，旧按钮和旧计时器不会影响重试', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const a = Promise.withResolvers()
  const b = Promise.withResolvers()
  const send = t.mock.method(globalThis, 'fetch', () => a.promise)
  start()
  const old = studioTask().job.id
  t.mock.timers.tick(1000)
  stopStudio(old)
  assert.equal(studioTask().phase, 'cancelled')
  assert.equal(send.mock.calls[0].arguments[1].signal.aborted, true)
  send.mock.mockImplementation(() => b.promise)
  start(true)
  stopStudio(old)
  a.resolve(success())
  t.mock.timers.tick(299000)
  await flush()
  assert.equal(studioTask().phase, 'running')
  assert.equal(cachedPhoto('view'), undefined)
  b.resolve(success())
  await flush()
  assert.equal(studioTask().phase, 'done')
})

test('卡住的请求或回包读取受同一总时限约束，超时后可手动重试', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const hang of ['fetch', 'json']) {
    const pending = Promise.withResolvers()
    const send = t.mock.method(globalThis, 'fetch', async () =>
      hang === 'fetch' ? pending.promise : { ok: true, status: 200, json: () => pending.promise },
    )
    start()
    await flush()
    t.mock.timers.tick(300000)
    assert.equal(studioTask().phase, 'timeout')
    assert.equal(send.mock.calls[0].arguments[1].signal.aborted, true)
    pending.resolve(hang === 'fetch' ? success() : await success().json())
    await flush()
    assert.equal(cachedPhoto('view'), undefined)
    send.mock.mockImplementation(async () => success())
    start(true)
    await flush()
    assert.equal(studioTask().phase, 'done')
    send.mock.restore()
    resetStudio()
  }
})

test('只对本机繁忙与队列已满进行退避，明确超时不循环重投', async (t) => {
  for (const [status, phase] of [[429, 'failed'], [504, 'timeout']]) {
    const send = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ error: 'other' }, { status }),
    )
    start(true)
    await flush()
    assert.equal(studioTask().phase, phase)
    assert.equal(send.mock.callCount(), 1)
    send.mock.restore()
  }
})
