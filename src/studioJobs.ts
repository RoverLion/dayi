import {
  cachedPhoto,
  clearStudioPhotos,
  discardPhoto,
  keepPhoto,
  studioPhotoLifetime,
} from './studioCache.ts'

export type LocalJob = { id: string; started: number; queued: boolean }
type Task = {
  key: string
  room: string
  job: LocalJob
  background: boolean
  phase: 'running' | 'done' | 'failed' | 'offline' | 'cancelled' | 'timeout' | 'busy'
  cached?: boolean
}

// 一个试衣间只保留最后一次选定的机位。页面只订阅状态，不持有请求和重试计时器。
const listeners = new Set<() => void>()
let task: Task | undefined
let controller: AbortController | undefined
let expiry: ReturnType<typeof setTimeout> | undefined
let deadline: ReturnType<typeof setTimeout> | undefined

export function subscribeStudio(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function studioTask() {
  return task
}

function publish(next?: Task) {
  task = next
  for (const listener of listeners) listener()
}

export function cancelStudio() {
  clearTimeout(deadline)
  controller?.abort()
  controller = undefined
  clearTimeout(expiry)
  if (task) publish()
}

// 原机位显示取消或超时提示，直到用户主动重试或换装。直接移除任务会触发自动生成。
export function stopStudio(id: string, reason: 'cancelled' | 'timeout' = 'cancelled') {
  if (!controller || task?.phase !== 'running' || task.job.id !== id) return
  const active = controller
  finish(active.signal, reason)
  active.abort()
}

export function resetStudio() {
  cancelStudio()
  clearStudioPhotos()
}

export function enterStudio(key: string | undefined) {
  if (task && task.key !== key) cancelStudio()
  if (task?.background) {
    clearTimeout(expiry)
    publish({ ...task, background: false })
  }
}

export function leaveStudio() {
  if (task?.phase === 'running') publish({ ...task, background: true })
  else cancelStudio()
}

export function rejectStudioImage(key: string, id: string) {
  if (cachedPhoto(key)?.id !== id) return false
  discardPhoto(key)
  return true
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, 1200)
    signal.addEventListener('abort', done, { once: true })
  })
}

export function startStudio(
  key: string,
  room: string,
  degrees: number,
  captureBody: () => string,
  force: boolean,
) {
  const previous = cachedPhoto(key)
  if (task?.key === key && task.phase === 'running') return
  if (!force && previous) return
  cancelStudio()
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
  const job = { id, started: Date.now(), queued: false }
  const ac = new AbortController()
  controller = ac
  // 从第一次提交开始计时，覆盖排队、请求体传输、读取结果和图片解码。
  deadline = setTimeout(() => stopStudio(id, 'timeout'), 300_000)
  publish({ key, room, job, background: false, phase: 'running' })
  // 先从仍有效的 WebGL 上下文读取一次。排队和推理只传递序列化的引导图。
  try {
    void render(captureBody(), job, ac.signal, degrees, !!previous)
  } catch {
    finish(ac.signal, 'failed')
  }
}

function finish(signal: AbortSignal, phase: Task['phase'], cached = false) {
  if (signal.aborted || !task) return
  clearTimeout(deadline)
  controller = undefined
  // 离开时的提示和缓存同寿命。正在查看的页面不能因为定时过期而自动重渲。
  if (task.background) expiry = setTimeout(cancelStudio, studioPhotoLifetime)
  publish({ ...task, phase, cached })
}

async function render(
  body: string,
  job: LocalJob,
  signal: AbortSignal,
  degrees: number,
  replacing: boolean,
) {
  try {
    for (let attempt = 0; !signal.aborted; attempt++) {
      const response = await fetch('/api/local-refine', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Dayi-Job': job.id,
          'X-Dayi-Background': '1',
        },
        body,
      })
      if (signal.aborted || !task) return
      // 兼容尚未升级的本机服务及队列已满的情况。
      if (response.status === 429) {
        const { error } = await response.json()
        if (signal.aborted || !task) return
        if (error !== 'busy' && error !== 'queue_full') return finish(signal, 'failed')
        if (attempt >= 45) return finish(signal, 'busy')
        publish({ ...task, job: { ...job, queued: true } })
        await pause(signal)
        if (signal.aborted || !task) return
        publish({ ...task, job })
        continue
      }
      if (response.status === 504) return finish(signal, 'timeout')
      if (response.status === 503) return finish(signal, 'offline')
      const out = await response.json()
      if (
        !response.ok ||
        typeof out.image !== 'string' ||
        !out.image.startsWith('data:image/png;base64,')
      )
        throw Error()
      if (signal.aborted) return
      if (replacing) {
        const check = new globalThis.Image()
        check.src = out.image
        await check.decode()
      }
      // 解码期间也可能换装或清除本人脸模，迟到的结果不能回填。
      if (signal.aborted || !task) return
      keepPhoto(task.key, {
        id: job.id,
        cached: out.cached === true,
        url: out.image,
        title: '本机 AI · ' + degrees + '°',
        seconds: out.seconds,
      })
      return finish(signal, 'done', out.cached === true)
    }
  } catch {
    finish(signal, 'failed')
  }
}
