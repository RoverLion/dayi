import React, { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { isClay, type Model } from './human'
import { pick } from './media'
import { fitPortrait, type FaceFit } from './faceFit'
import { Btn, Link, ui, red, green } from './ui'
import { clearStudioPhotos } from './studioCache'

type PersonalFace = { fit: FaceFit; mode: Model; version: number }
type State = { face?: PersonalFace; setFace: (next?: PersonalFace) => void }
export const FaceContext = createContext<State>({ setFace: () => {} })

type Mark = { x: number; y: number; z: number }
type FaceWindow = Window & { dayiLandmarks?: (input: ImageData) => Promise<Mark[][]> }
let runtime: Promise<void> | undefined
let version = 0

async function landmarks(input: ImageData) {
  if (!runtime) {
    runtime = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.type = 'module'
      script.src = '/face/face.mjs'
      script.onload = () => resolve()
      script.onerror = () => reject(Error())
      document.head.appendChild(script)
    })
  }
  try {
    await runtime
    const detect = (window as FaceWindow).dayiLandmarks
    if (!detect) throw Error()
    return await detect(input)
  } catch {
    runtime = undefined
    throw Error('本机脸模组件未就绪，请检查本地预览服务和模型文件。')
  }
}

export function PortraitSettings({ model }: { model: Model }) {
  const { face, setFace } = useContext(FaceContext)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  if (Platform.OS !== 'web') return null
  async function choose() {
    if (busy || isClay(model)) return
    setBusy(true)
    setStatus('')
    try {
      const photo = await pick(false, 1024)
      if (!photo || !alive.current) return
      const { width, height, data } = photo.raw
      const results = await landmarks(new ImageData(new Uint8ClampedArray(data), width, height))
      if (!alive.current) return
      if (!results.length) throw Error('未找到清晰人脸，请用光线均匀的单人正面照。')
      if (results.length !== 1) throw Error('检测到多张人脸，请仅选择本人的单人照。')
      const fit = fitPortrait(results[0], photo.raw)
      clearStudioPhotos()
      setFace({ mode: model, fit, version: ++version })
    } catch (err) {
      if (alive.current)
        setStatus(err instanceof Error ? err.message : '无法生成脸模，请重新选照片。')
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  return (
    <View style={[ui.block, { gap: 8 }]}>
      <View style={ui.between}>
        <Text style={ui.h}>本人脸模</Text>
        {face && !busy && (
          <Link
            text="移除脸模"
            on={() => {
              setFace()
              clearStudioPhotos()
              setStatus('')
            }}
          />
        )}
      </View>
      <Text style={ui.sub}>
        请选择单人正面近照，双眼平视、自然闭嘴，避免遮挡。照片在本页解析，刷新后清除脸模。开启本机
        AI 时，当前 3D 画面会送到本机推理。
      </Text>
      {face && (
        <Text accessibilityLiveRegion="polite" style={{ color: green }}>
          {face.mode === model
            ? '已应用本人脸模 · ' + model
            : '切换到' + face.mode + '可查看本人脸模'}
        </Text>
      )}
      {isClay(model) ? (
        <Text style={ui.sub}>请先选择女模或男模。</Text>
      ) : busy ? (
        <Text accessibilityLiveRegion="polite" style={ui.sub}>
          正在本机解析五官…
        </Text>
      ) : (
        <Btn alt on={choose}>
          {face ? '更换本人照片' : '用本人照片生成脸模'}
        </Btn>
      )}
      {!!status && (
        <Text style={{ color: red }} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
    </View>
  )
}
