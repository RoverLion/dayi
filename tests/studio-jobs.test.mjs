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
