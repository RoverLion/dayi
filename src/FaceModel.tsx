import React, { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { isClay, isMale, type Model } from './human'
import { pick } from './media'
import { fitPortrait, type FaceFit } from './faceFit'
import { Btn, Link, ui, red, green } from './ui'
import { resetStudio } from './studioJobs'

type PersonalFace = { fit: FaceFit; version: number; enabled: boolean }
type Faces = Partial<Record<'女模' | '男模', PersonalFace>>
type State = { faces: Faces; setFaces: React.Dispatch<React.SetStateAction<Faces>> }
export const FaceContext = createContext<State>({ faces: {}, setFaces: () => {} })

const template = (model: Model) => (isMale(model) ? '男模' : '女模')
export function usePersonalFace(model: Model) {
  const face = useContext(FaceContext).faces[template(model)]
  return face?.enabled ? face : undefined
}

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
  // 切换骨架或离开时使上一次选图失效，避免迟到的识别结果落在另一张脸上。
  return <PortraitEditor key={template(model)} model={model} />
}

function PortraitEditor({ model }: { model: Model }) {
  const { faces, setFaces } = useContext(FaceContext)
  const target = template(model)
  const face = faces[target]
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
  function apply(next?: PersonalFace) {
    resetStudio()
    setStatus('')
    setFaces((prev) => ({ ...prev, [target]: next }))
  }
  async function choose() {
    if (busy) return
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
      apply({ fit, version: ++version, enabled: true })
    } catch (err) {
      if (alive.current)
        setStatus(err instanceof Error ? err.message : '无法生成脸模，请重新选照片。')
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  return (
    <View style={[ui.block, { gap: 11 }]}>
      <View style={ui.between}>
        <Text style={ui.h}>本人脸模 · {target}</Text>
        {face && !busy && <Link text="移除脸模" on={() => apply()} />}
      </View>
      <Text style={ui.sub}>
        用本人单人正面照，双眼平视，露出额头和下巴。原照只在浏览器内解析，刷新后清除脸模。开启 AI
        精渲时，含脸模的 3D 画面会送到本机推理。
      </Text>
      {face && (
        <View style={{ gap: 5 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: green }}>
            {face.enabled ? '已拟合本人脸模 · ' + target : '正在使用默认脸模 · ' + target}
          </Text>
          {isClay(model) && <Text style={ui.sub}>白模只展示几何轮廓。</Text>}
          {!busy && (
            <Link
              text={face.enabled ? '对比默认脸模' : '切回本人脸模'}
              on={() => apply({ ...face, enabled: !face.enabled })}
            />
          )}
        </View>
      )}
      {busy ? (
        <Text accessibilityLiveRegion="polite" style={ui.sub}>
          正在本机解析五官…
        </Text>
      ) : (
        <Btn alt={!!face} on={choose}>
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
