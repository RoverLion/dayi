import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { isClay, isMale, type Model } from './human'
import { launchImageLibraryAsync } from 'expo-image-picker'
import { releasePickedURL } from './media'
import { fitPortrait, type FaceFit } from './faceFit'
import { Btn, Choice, Link, ui, red, green } from './ui'
import { faceShapes, type FaceShape } from './faceShape'
import type { HairStyle } from './hairStyle'
import { cancelStudio, resetStudio } from './studioJobs'

type PersonalFace = {
  fit?: FaceFit
  photoId?: number
  enabled: boolean
  shape: FaceShape
  hair: HairStyle
  suggestion?: HairStyle
}
type Faces = Partial<Record<'女模' | '男模', PersonalFace>>
type State = { faces: Faces; setFaces: React.Dispatch<React.SetStateAction<Faces>> }
export const FaceContext = createContext<State>({ faces: {}, setFaces: () => {} })

const template = (model: Model) => (isMale(model) ? '男模' : '女模')
export function usePersonalFace(model: Model) {
  const face = useContext(FaceContext).faces[template(model)]
  // 同一张照片切回同一组合时复用精渲缓存，键里不存照片和面部数据。
  return useMemo(
    () =>
      face?.enabled
        ? {
            ...face,
            version: JSON.stringify([face.photoId, face.shape, face.hair]),
          }
        : undefined,
    [face],
  )
}

type Mark = { x: number; y: number; z: number }
type FaceWindow = Window & {
  dayiLandmarks?: (input: ImageData) => Promise<Mark[][]>
  dayiHair?: (input: ImageData, points: Mark[]) => Promise<'long' | 'short' | 'tied' | undefined>
}
let runtime: Promise<void> | undefined
let nextPhotoId = 0

// 照片建脸直接读取原图像素，避免小图经过衣柜入库的 JPEG 压缩后丢失发束和唇线。
async function pickPortrait() {
  const chosen = await launchImageLibraryAsync({ mediaTypes: ['images'] })
  if (chosen.canceled) return
  const { uri } = chosen.assets[0]
  try {
    const image = document.createElement('img')
    image.src = uri
    await image.decode()
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法读取头像，请更换浏览器再试')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    releasePickedURL(uri)
  }
}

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
  const web = Platform.OS === 'web'
  const hair = face?.hair ?? '原发型'
  const shape = face?.shape ?? '原脸型'
  const shapes: FaceShape[] = [face?.fit ? '照片轮廓' : '原脸型', ...faceShapes]
  const styles: HairStyle[] = isMale(model)
    ? ['原发型', '短寸', '蓬松短发']
    : ['原发型', '低马尾', '齐肩短发', '盘发']
  function customize(nextHair: HairStyle, nextShape: FaceShape) {
    if (busy || (hair === nextHair && shape === nextShape)) return
    cancelStudio()
    setStatus('')
    const next =
      !face?.fit && nextHair === '原发型' && nextShape === '原脸型'
        ? undefined
        : { ...face, enabled: true, hair: nextHair, shape: nextShape }
    setFaces((prev) => ({ ...prev, [target]: next }))
  }
  function apply(next?: PersonalFace) {
    if (face?.fit !== next?.fit) resetStudio()
    else cancelStudio()
    setStatus('')
    setFaces((prev) => ({ ...prev, [target]: next }))
  }
  async function choose() {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      const image = await pickPortrait()
      if (!image || !alive.current) return
      const results = await landmarks(image)
      if (!alive.current) return
      if (!results.length) throw Error('未找到清晰人脸，请用光线均匀的单人正面照。')
      if (results.length !== 1) throw Error('检测到多张人脸，请仅选择本人的单人照。')
      const fit = fitPortrait(results[0], {
        width: image.width,
        height: image.height,
        data: new Uint8Array(image.data.buffer),
      })
      const hint = await (window as FaceWindow).dayiHair?.(image, results[0]).catch(() => undefined)
      if (!alive.current) return
      const suggestion =
        hint === 'short'
          ? isMale(model)
            ? '短寸'
            : '齐肩短发'
          : !isMale(model) && hint === 'tied'
            ? '低马尾'
            : !isMale(model) && hint === 'long'
              ? '原发型'
              : undefined
      apply({
        fit,
        photoId: ++nextPhotoId,
        enabled: true,
        shape: '照片轮廓',
        hair: suggestion ?? hair,
        suggestion,
      })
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
        <Text style={ui.h}>
          {web ? '本人脸模' : '脸型与发型'} · {target}
        </Text>
        {face && !busy && <Link text={face.fit ? '移除脸模' : '恢复默认'} on={() => apply()} />}
      </View>
      {web && !face?.fit && (
        <Text style={ui.sub}>用单人正面照，尽量露出发顶、双耳和下巴。也可以直接选择预设。</Text>
      )}
      {face && (
        <View style={[ui.between, { flexWrap: 'wrap' }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: green }}>
            {face.enabled
              ? (face.fit ? '已拟合本人脸模 · ' : '已应用预设 · ') + target
              : '正在使用默认脸模 · ' + target}
          </Text>
          {!busy && (
            <Link
              text={face.enabled ? '对比默认脸模' : face.fit ? '切回本人脸模' : '切回预设'}
              on={() => apply({ ...face, enabled: !face.enabled })}
            />
          )}
        </View>
      )}
      {web &&
        (busy ? (
          <Text accessibilityLiveRegion="polite" style={ui.sub}>
            正在本机拟合脸型、五官和发型…
          </Text>
        ) : (
          <Btn alt={!!face?.fit} on={choose}>
            {face?.fit ? '更换本人照片' : '用本人照片生成脸模'}
          </Btn>
        ))}
      {!!status && (
        <Text style={{ color: red }} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
      {isClay(model) && <Text style={ui.sub}>白模只展示几何轮廓。</Text>}
      {!busy && face?.enabled !== false && (
        <>
          <Text style={ui.t} accessibilityLiveRegion="polite">
            脸型 · {shape}
          </Text>
          <Choice options={shapes} value={shape} on={(v) => customize(hair, v)} />
          {!isClay(model) && (
            <>
              <Text style={ui.t} accessibilityLiveRegion="polite">
                发型 · {hair}
              </Text>
              <Choice options={styles} value={hair} on={(v) => customize(v, shape)} />
              {face?.fit && (
                <Text style={ui.sub}>
                  {face.suggestion
                    ? '按可见发量建议' + face.suggestion + '，可自行调整。'
                    : '照片里的发型不够明确，请手选接近的样式。'}
                </Text>
              )}
            </>
          )}
        </>
      )}
      {web && (
        <Text style={ui.sub}>
          原照只在浏览器内解析。刷新后清除脸模和预设。开启 AI 精渲时，含脸模的 3D
          画面会送到本机推理。
        </Text>
      )}
    </View>
  )
}
