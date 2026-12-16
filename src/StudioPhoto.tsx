import React, { useState, useEffect, useMemo, useRef } from 'react'
import { View, Image, Animated, StyleSheet, Platform } from 'react-native'
import { createJob, type LocalJob } from './LocalProgress'
import type { Garment } from './engine'
import { isClay, type Model } from './human'
import type { Figure } from './tailor'
import {
  sceneKey,
  cachedPhoto,
  keepPhoto,
  discardPhoto,
  clearStudioPhotos,
  type Picture,
} from './studioCache'
import { guideUri, type Pixels } from './angles'
type Props = {
  model: Model
  look: Garment[]
  figure: Figure
  faceVersion?: number
  degrees: number
  tilt: number
  portrait: boolean
  ready: boolean
  enabled: boolean
  capture: () => Pixels | undefined
}
export async function clearStudioCache() {
  clearStudioPhotos()
  if (Platform.OS !== 'web') return
  const result = await fetch('/api/local-cache/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  const status = result.ok ? await result.json() : null
  if (status?.cleared !== true && status?.disabled !== true) throw Error('本机缓存服务不可用')
}

export const photoModes = { fast: '快速预览', natural: '自然棚拍', faithful: '保留版型' } as const
type State = 'starting' | 'ready' | 'unavailable'

export function useStudioPhoto({
  model,
  look,
  figure,
  faceVersion,
  degrees,
  tilt,
  portrait,
  ready,
  enabled,
  capture,
}: Props) {
  const [foreground, show] = useState(true)
  const [service, setService] = useState<State>()
  const [mode, setMode] = useState<keyof typeof photoModes>('fast')
  const [retry, retryNow] = useState(0)
  const [showOriginal, compare] = useState(false)
  const active = Platform.OS === 'web' && enabled && !isClay(model) && look.length > 0
  useEffect(() => {
    if (!active) return
    const listen = () => show(!document.hidden)
    listen()
    document.addEventListener('visibilitychange', listen)
    return () => document.removeEventListener('visibilitychange', listen)
  }, [active])
  useEffect(() => {
    if (!active || !foreground || service === 'ready') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      let state: State = 'unavailable'
      try {
        const response = await fetch('/api/capabilities', { signal: controller.signal })
        const info = await response.json()
        if (response.ok && info.localAI === true) state = 'ready'
        else if (info.localState === 'starting') state = 'starting'
      } catch {}
      if (controller.signal.aborted) return
      setService(state)
      if (state !== 'ready') timer = setTimeout(check, state === 'starting' ? 2400 : 10000)
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [active, foreground, retry, service])
  const room = useMemo(() => sceneKey(model, figure, look), [model, figure, look])
  const key = JSON.stringify([room, faceVersion, degrees, tilt, portrait, mode])
  const refresh = useRef<string | undefined>(undefined)
  const view = useMemo(() => ({}), [key, ready, active, foreground, retry, service])
  const [result, update] = useState<{
    view: object
    job?: LocalJob
    status?: string
    photo?: Picture
    failed?: boolean
  }>()
  useEffect(() => {
    compare(false)
    const force = refresh.current === key
    refresh.current = undefined
    if (!active || !ready || !foreground) return
    const previous = cachedPhoto(key)
    if (previous) update({ view, photo: previous })
    if ((previous && !force) || service !== 'ready') return
    const ac = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const publish = (photo: Picture) => {
      if (ac.signal.aborted) return
      keepPhoto(key, photo)
      update({ view, photo })
    }
    async function run() {
      if (document.hidden || ac.signal.aborted) return
      try {
        const job = createJob()
        update({ view, job, photo: previous, status: force ? '重新生成中' : '正在读取当前视角' })
        const body = JSON.stringify({
          regenerate: force || undefined,
          personal: faceVersion ? true : undefined,
          guide: guideUri(capture()),
          yaw: degrees,
          tilt: Number(tilt.toFixed(5)),
          model,
          framing: portrait ? 'upper' : 'full',
          strength: mode,
          items: look.map(({ slot, asset, photo, color, fabric }) => ({
            slot,
            asset: photo ? undefined : asset,
            color,
            fabric,
          })),
        })
        for (let attempt = 0; ; attempt++) {
          update({
            view,
            job,
            photo: previous,
            status: force ? '重新生成中' : photoModes[mode] + ' · ' + degrees + '°',
          })
          const response = await fetch('/api/local-refine', {
            method: 'POST',
            signal: ac.signal,
            headers: { 'Content-Type': 'application/json', 'X-Dayi-Job': job.id },
            body,
          })
          if (ac.signal.aborted) return
          if (response.status === 429 && attempt < 45) {
            update({
              view,
              photo: previous,
              job: { ...job, queued: true },
              status: '等待本机 AI 空闲',
            })
            await new Promise<void>((resolve) => {
              const done = () => {
                ac.signal.removeEventListener('abort', done)
                resolve()
              }
              timer = setTimeout(done, 1200)
              ac.signal.addEventListener('abort', done, { once: true })
            })
            if (ac.signal.aborted) return
            continue
          }
          if (response.status === 503) {
            setService('unavailable')
            return
          }
          const out = await response.json()
          if (
            !response.ok ||
            typeof out.image !== 'string' ||
            !out.image.startsWith('data:image/png;base64,')
          )
            throw Error()
          // 确认新图能解码，再替换缓存与屏幕中的旧图。
          if (previous) {
            const check = new globalThis.Image()
            check.src = out.image
            await check.decode()
          }
          return publish({
            id: job.id,
            cached: out.cached === true,
            url: out.image,
            title: '本机 AI · ' + degrees + '°',
            seconds: out.seconds,
          })
        }
      } catch {
        if (!ac.signal.aborted)
          update({
            view,
            photo: previous,
            status: previous ? '重新生成失败，已保留原图' : '本机生成失败，保留 3D',
            failed: true,
          })
      }
    }
    // 只自动生成停稳后的最后一个视角，用户明确要求时直接开始。
    timer = setTimeout(run, force ? 0 : 850)
    return () => {
      ac.abort()
      clearTimeout(timer)
    }
  }, [view])
  const current = result?.view === view ? result : undefined
  const photo =
    current?.photo ??
    (refresh.current === key && ready && foreground && active ? result?.photo : undefined)
  const status = !active
    ? ''
    : current?.failed || current?.job
    ? current.status || ''
    : service === 'starting' && !photo
    ? '本机 AI 正在加载'
    : service === 'unavailable'
    ? photo
      ? '复用本机成图 · AI 离线'
      : '本机 AI 未连接，显示 3D'
    : photo
    ? showOriginal
      ? '当前视角原始模型'
      : photo.cached
      ? '复用本机成图'
      : '本机生成 · ' + photo.seconds + ' 秒'
    : current?.status || ''
  return {
    picture: showOriginal ? undefined : photo,
    status,
    available: active && service === 'ready',
    canCompare: !!photo,
    toggle: () => compare((v) => !v),
    failed: current?.failed,
    rejectImage: () => {
      discardPhoto(key)
      update((prev) =>
        prev?.view === view ? { view, failed: true, status: '图片加载失败，已保留 3D' } : prev,
      )
    },
    regenerate: () => {
      if (current?.job || refresh.current || service !== 'ready') return
      refresh.current = key
      retryNow((v) => v + 1)
    },
    mode,
    setMode,
    job: current?.job,
  }
}

export function StudioPhoto({
  picture,
  width,
  height,
  zoom,
  focus,
  onFailure,
}: {
  picture: Picture
  width: number
  height: number
  zoom: number
  focus: number
  onFailure: () => void
}) {
  const opacity = useRef(new Animated.Value(0)).current
  const [loaded, load] = useState(false)
  useEffect(() => {
    if (!loaded) return
    const fade = Animated.timing(opacity, {
      toValue: 1,
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    })
    fade.start()
    return () => fade.stop()
  }, [opacity, loaded])
  const h = Math.min(height, width * 1.64) * zoom
  const w = (h * 2) / 3
  const top = (height - h) * 0.5 + focus * h * 0.88
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { opacity, backgroundColor: '#eceae6' }]}
    >
      <Image
        source={{ uri: picture.url }}
        fadeDuration={0}
        onLoad={() => load(true)}
        onError={onFailure}
        resizeMode="contain"
        style={{ position: 'absolute', width: w, height: h, top, left: (width - w) / 2 }}
      />
    </Animated.View>
  )
}
