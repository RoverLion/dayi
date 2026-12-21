import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react'
import { View, Image, Animated, StyleSheet, Platform } from 'react-native'
import {
  enterStudio,
  leaveStudio,
  rejectStudioImage,
  resetStudio,
  startStudio,
  stopStudio,
  studioTask,
  subscribeStudio,
} from './studioJobs'
import type { Garment } from './engine'
import { isClay, type Model } from './human'
import type { Figure } from './tailor'
import { cachedPhoto, sceneKey, type Picture } from './studioCache'
import { captureRequest, type Capture } from './angles'
type Props = {
  model: Model
  look: Garment[]
  figure: Figure
  faceVersion?: string
  appearance: 'default' | 'styled' | 'personal'
  degrees: number
  tilt: number
  portrait: boolean
  ready: boolean
  fitting: boolean
  enabled: boolean
  mode: keyof typeof photoModes
  capture: Capture
}
export async function clearStudioCache() {
  resetStudio()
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
  appearance,
  degrees,
  tilt,
  portrait,
  ready,
  fitting,
  enabled,
  mode,
  capture,
}: Props) {
  const [service, setService] = useState<State>()
  const [showOriginal, compare] = useState(false)
  const [broken, setBroken] = useState<string>()
  const inRoom = Platform.OS === 'web' && fitting
  const active = inRoom && enabled && !isClay(model) && look.length > 0
  useEffect(() => {
    if (!active || service === 'ready') return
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
  }, [active, service])
  const room = useMemo(() => sceneKey(model, figure, look), [model, figure, look])
  const key = JSON.stringify([room, faceVersion, degrees, tilt, portrait, mode])
  const snapshot = useSyncExternalStore(subscribeStudio, studioTask, studioTask)
  const current = active && snapshot?.key === key ? snapshot : undefined
  const job = current?.phase === 'running' ? current.job : undefined
  const failed = (!!current && current.phase !== 'running' && current.phase !== 'done') || broken === key
  const photo = useMemo(() => {
    if (!active || !ready) return
    const hit = cachedPhoto(key)
    if (hit && current?.phase === 'done') hit.cached = current.cached === true
    return hit
  }, [key, ready, active, current, broken])

  const pending = useRef<(() => void) | undefined>(undefined)
  // 只有试穿页管理任务。体型设置也会挂载 Viewer，但不接管原机位。
  useLayoutEffect(() => {
    if (!inRoom) return
    const flush = () => pending.current?.()
    const visibility = () => {
      if (document.hidden) flush()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      // 导航离开时先截取已就绪的画面，再由 Viewer 释放 WebGL。
      flush()
      leaveStudio()
    }
  }, [inRoom])

  useLayoutEffect(() => {
    if (inRoom) enterStudio(active ? key : undefined)
    compare(false)
    setBroken(undefined)
  }, [inRoom, active, key])

  useEffect(() => {
    if (current?.phase === 'offline') setService('unavailable')
  }, [current])

  function start(force: boolean) {
    startStudio(
      key,
      room,
      degrees,
      () =>
        captureRequest(capture, {
          regenerate: force || undefined,
          personal: appearance === 'personal' || undefined,
          styled: appearance === 'styled' || undefined,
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
        }),
      force,
    )
  }

  useLayoutEffect(() => {
    if (!active || !ready || job || failed || photo || service !== 'ready') return
    const run = () => {
      if (pending.current !== run) return
      pending.current = undefined
      start(false)
    }
    pending.current = run
    // 拖动时 ready 为 false。停稳后只合并连续换装，精渲帧可同时完成。
    const timer = setTimeout(run, 320)
    if (document.hidden) run()
    return () => {
      clearTimeout(timer)
      pending.current = undefined
    }
  }, [key, ready, active, job, failed, photo, service, capture])

  function describe() {
    if (!active) return ''
    if (broken === key) return '图片加载失败，已保留 3D'
    if (current?.phase === 'cancelled') return photo ? '已取消，保留原图' : '已取消生成'
    if (current?.phase === 'timeout') return '生成超时，可重新生成'
    if (current?.phase === 'busy') return '本机繁忙，请稍后重试'
    if (current?.phase === 'offline') return service === 'ready' ? '连接已恢复，可重新生成' : '本机 AI 未连接'
    if (failed) return photo ? '重新生成失败，已保留原图' : '本机生成失败，保留 3D'
    if (job) return photo ? '重新生成中' : '正在生成试穿图'
    if (service === 'starting' && !photo) return '本机 AI 正在加载'
    if (service === 'unavailable') return photo ? '复用本机成图 · AI 离线' : '本机 AI 未连接，显示 3D'
    if (!photo) return ''
    if (showOriginal) return '当前视角原始模型'
    return photo.cached ? '复用本机成图' : '本机生成 · ' + photo.seconds + ' 秒'
  }
  return {
    picture: showOriginal ? undefined : photo,
    status: describe(),
    available: active && service === 'ready',
    canCompare: !!photo,
    toggle: () => compare((v) => !v),
    failed,
    cancel: () => { if (job) stopStudio(job.id) },
    rejectImage: () => {
      if (photo && rejectStudioImage(key, photo.id)) setBroken(key)
    },
    regenerate: () => {
      if (!ready || job || service !== 'ready') return
      compare(false)
      setBroken(undefined)
      start(true)
    },
    job,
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
