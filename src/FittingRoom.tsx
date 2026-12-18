import { fitStudioGarment } from './studioForm'
import { clayModel, figureProfile, isClay, wearing, type Model } from './human'
import type { Raster } from './vision'
import { loadHuman, loadWeaves } from './models'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, PanResponder, Platform, ScrollView, useWindowDimensions } from 'react-native'
import { GLView, type ExpoWebGLRenderingContext as GL } from 'expo-gl'
import {
  Camera,
  Check,
  Heart,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  ScanLine,
  X,
} from 'lucide-react-native'
import { goods, type Garment, type Slot } from './engine'
import type { Data } from './store'
import { dress, patternOf, bound, garmentFit } from './fitting'
import { garmentSurface } from './media'
import { guideUri, type GuideTarget } from './angles'
import { studio } from './studio'
import { proportions, tailor, whiteModel, type Mesh } from './tailor'
import { Btn, Title, Hit, ItemImage, Link, ui, subtle, ink, red, green, paper, fog } from './ui'
import { StudioPhoto, useStudioPhoto, photoModes } from './StudioPhoto'
import { usePersonalFace } from './FaceModel'
import { applyHairStyle } from './hairStyle'
import { shoulderHair } from './shoulderHair'
import { applyPortrait } from './faceFit'
import { LocalProgress } from './LocalProgress'

// 体型或整套衣服切换时，在两件衣服的网格生成之间留出处理手势的机会。
function yieldForInput() {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  return scheduler?.yield
    ? scheduler.yield()
    : new Promise<void>((resolve) => setTimeout(resolve, 0))
}

const slots: Slot[] = ['上衣', '下装', '连衣裙', '外套', '鞋履', '包袋']
const upperZoom = 1.91
const upperFocus = 0.222
const portraitTop = 0.033

// 特写从上身图居中取景，去掉顶端部分留白。导出时保留实际像素，不再插值或请求推理。
async function portraitCrop(url: string, magnification: number) {
  const image = document.createElement('img')
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 2 * Math.round(image.naturalWidth / magnification / 2)
  canvas.height = (canvas.width * 3) / 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('无法导出特写')
  ctx.drawImage(image, (canvas.width - image.naturalWidth) / 2, -Math.round(image.naturalHeight * portraitTop))
  return canvas.toDataURL('image/png')
}

export type FittingCamera = {
  yaw: number
  tilt: number
  zoom: number
  portrait: boolean
  auto: boolean
  mode: keyof typeof photoModes
  active?: Slot
  restore?: { model: Model; look: Garment[] }
}
type CameraRef = React.RefObject<FittingCamera | undefined>
type Props = {
  camera?: CameraRef
  model: Model
  setModel: (m: Model) => void
  data: Data
  look: Garment[]
  change: (items: Garment[]) => void
  upload: () => void
  settings: () => void
  portrait: () => void
  back: () => void
  notify: (t: string) => void
  saved: boolean
  save: () => void
}

class ViewGuard extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <Text style={{ color: red, padding: 22 }}>当前设备无法开启 3D，请打开硬件加速后重试。</Text>
    ) : (
      this.props.children
    )
  }
}
const Canvas = React.memo(function Canvas({ ready }: { ready: (gl: GL) => void }) {
  return <GLView style={{ flex: 1 }} msaaSamples={4} onContextCreate={ready} />
})

export function Viewer({
  model,
  setModel,
  look,
  data,
  active,
  wide,
  fitting = false,
  inspect = false,
  camera,
}: {
  camera?: CameraRef
  model: Model
  setModel: (m: Model) => void
  look: Garment[]
  data: Data
  active: Slot
  wide: boolean
  fitting?: boolean
  inspect?: boolean
}) {
  const { height, width } = useWindowDimensions()
  const [ctx, setCtx] = useState<ReturnType<typeof studio>>()
  const [failed, fail] = useState(false)
  const [yaw, turn] = useState(camera?.current?.yaw ?? (fitting || inspect ? 0 : 0.18))
  const [tilt, tip] = useState(camera?.current?.tilt ?? 0.035)
  const [zoom, scale] = useState(camera?.current?.zoom ?? (inspect ? 4.35 : 1))
  const [portrait, detail] = useState(camera?.current?.portrait ?? false)
  const headshot = portrait && zoom > 1
  const [dragging, setDragging] = useState(false)
  const [size, resize] = useState(0)
  const [auto, enable] = useState(camera?.current?.auto ?? true)
  const [mode, setMode] = useState<keyof typeof photoModes>(camera?.current?.mode ?? 'fast')
  React.useLayoutEffect(() => {
    if (camera)
      camera.current = {
        yaw,
        tilt,
        zoom,
        portrait,
        auto,
        mode,
        active: fitting ? active : camera.current?.active,
        restore: camera.current?.restore,
      }
  }, [camera, yaw, tilt, zoom, portrait, auto, mode, active, fitting])
  const [refined, finish] = useState<object>()
  const figure = useMemo(
    () => proportions(figureProfile(data.profile, model), data.scans),
    [data.profile, data.scans, model],
  )
  const [state, show] = useState<{
    weave?: Raster
    meshes: Mesh[]
    missing: string[]
    for: Garment[]
    shape: typeof figure
    version?: string
  }>()
  const weave = useMemo(() => loadWeaves().catch(() => undefined), [])
  const face = usePersonalFace(model)
  const personal = isClay(model) ? undefined : face
  const selectedModel = isClay(model) ? '白模' : model
  const base = useMemo(
    () =>
      loadHuman(figure, model)
        .then((human) => {
          applyPortrait(human, personal?.fit, model, personal?.shape)
          return personal ? applyHairStyle(human, personal.hair, model) : human
        })
        .catch(() => undefined),
    [figure, model, personal],
  )
  const layered = look.some((g) => g.slot === '外套')
  const bareWaist = isClay(model) && !look.some((g) => g.slot === '上衣')
  const cache = useMemo(() => new WeakMap<Garment, Mesh>(), [figure, layered, bareWaist])
  const ready = useCallback((gl: GL) => {
    try {
      setCtx(studio(gl))
    } catch (reason) {
      console.warn(String(reason))
      fail(true)
    }
  }, [])
  useEffect(() => () => ctx?.dispose(), [ctx])
  useEffect(() => {
    let live = true
    const missing: string[] = []
    Promise.all([
      base,
      weave,
      Promise.all(
        look.map((g) => (cache.has(g) ? undefined : garmentSurface(g).catch(() => undefined))),
      ),
    ])
      .then(async ([human, map, pictures]) => {
        if (!live) return
        const items: Mesh[] = []
        let started = Date.now()
        for (const [i, g] of look.entries()) {
          const hit = cache.get(g)
          if (hit) {
            items.push(hit)
            continue
          }
          if (Date.now() - started >= 12) {
            await yieldForInput()
            if (!live) return
            started = Date.now()
          }
          const pic = pictures[i]
          if (!pic) missing.push(g.name)
          const mesh = tailor(figure, g, pic, layered)
          if (human?.mannequin && (g.slot !== '下装' || bareWaist))
            fitStudioGarment(human.parts[0], mesh, figure)
          if (pic) cache.set(g, mesh)
          items.push(mesh)
        }
        const body = human ? wearing(human, look) : [whiteModel(figure)]
        if (!human) missing.push('人物')
        if (!map) missing.push('织纹')
        show({
          weave: map,
          meshes: shoulderHair([...body, ...items]),
          missing,
          for: look,
          shape: figure,
          version: personal?.version,
        })
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [base, cache, figure, look, layered, bareWaist, weave, personal])
  const viewing =
    state?.for === look && state.shape === figure && state.version === personal?.version
  const [paintedVersion, setPaintedVersion] = useState<string>()
  const displayZoom = portrait && !headshot ? upperZoom : zoom
  // 将上身成片的裁切位置逆投影到三维相机，以便和「看原模型」对齐。
  const focus = portrait
    ? upperFocus + ((0.5 - (headshot ? portraitTop : 0)) / upperZoom - 0.5 / displayZoom) / 0.88
    : inspect
      ? 0.402
      : { 上衣: 0.19, 下装: -0.16, 外套: 0.13, 连衣裙: 0, 包袋: -0.15, 鞋履: -0.4 }[active] *
        Math.min(1, (zoom - 1) * 0.81)
  const shot = useMemo(
    () => ({}),
    [ctx, state, viewing, yaw, tilt, zoom, focus, width, height, size, portrait, dragging, auto],
  )
  useEffect(() => {
    if (!ctx || !state || !viewing) return
    const draw = (sample: number) =>
      ctx.render(
        state.meshes,
        yaw,
        tilt,
        displayZoom,
        focus,
        state.shape,
        sample > 0,
        state.weave,
        false,
        sample,
      )
    let frame = 0,
      timeout: ReturnType<typeof setTimeout> | undefined
    const preview = () => {
      try {
        draw(0)
        setPaintedVersion(state.version)
      } catch (e) {
        console.warn(String(e))
        fail(true)
      }
    }
    frame = requestAnimationFrame(preview)
    if (!dragging && auto && viewing) {
      // 每一帧都属于一个确定的模型、衣服和机位。切换时取消剩余采样，避免上一套残留。
      let index = 0
      const next = () => {
        try {
          draw(++index)
          if (index === 4) finish(shot)
          if (index < 4) frame = requestAnimationFrame(next)
        } catch (e) {
          console.warn(String(e))
          preview()
        }
      }
      timeout = setTimeout(() => {
        frame = requestAnimationFrame(next)
      }, 240)
    }
    return () => {
      if (timeout) clearTimeout(timeout)
      cancelAnimationFrame(frame)
    }
  }, [shot, viewing])
  const pose = useRef([yaw, tilt]),
    start = useRef([yaw, tilt])
  pose.current = [yaw, tilt]
  const drag = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          start.current = pose.current
          setDragging(true)
        },
        onPanResponderRelease: () => setDragging(false),
        onPanResponderTerminate: () => setDragging(false),
        onPanResponderMove: (_, g) => {
          turn(start.current[0] + g.dx / 66)
          tip(bound(start.current[1] + g.dy / 230, -0.36, 0.36))
        },
      }),
    [],
  )
  const degrees = ((Math.round((yaw * 180) / Math.PI) % 360) + 360) % 360
  // 页面与本机服务采用同一精度记录相机，360° 转回原位仍能命中相同的成图。
  const shotTilt = Number(tilt.toFixed(3))
  const closeup = portrait || (active === '上衣' && zoom >= 2.5)
  const capture = useCallback(
    (target: GuideTarget) => {
      if (!state || !viewing) return
      // 独立绘制头肩近景，画幅覆盖模型高度的 29.2%，沿用主图的偏航和俯仰。
      const head = target === 'head'
      return ctx?.render(
        state.meshes,
        (degrees * Math.PI) / 180,
        shotTilt,
        head ? 1 / (0.88 * 0.292) : closeup ? upperZoom : 1,
        head ? 0.41 : closeup ? upperFocus : 0,
        state.shape,
        true,
        state.weave,
        target,
      )
    },
    [state, viewing, ctx, degrees, shotTilt, closeup],
  )
  const ai = useStudioPhoto({
    portrait: closeup,
    faceVersion: personal?.version,
    appearance: personal?.fit ? 'personal' : personal ? 'styled' : 'default',
    model,
    look,
    figure,
    degrees,
    tilt: shotTilt,
    capture,
    mode,
    fitting,
    enabled: auto,
    ready: !!(ctx && size && viewing && !state?.missing.length && !dragging && !failed),
  })
  const { picture, status } = ai
  // 小屏的鞋履和放大后的织纹需要完整可见，进度放到操作栏内。
  const inlineProgress = size < 500 || portrait || zoom > 1
  const [exportError, exportFailed] = useState(false)
  async function saveView() {
    if (!viewing || refined !== shot) return
    try {
      const link = document.createElement('a')
      link.href = picture && headshot
        ? await portraitCrop(picture.url, displayZoom / upperZoom)
        : picture?.url ?? guideUri(ctx?.snapshot())
      link.download = '搭衣-' + model + '-' + degrees + '度' + (headshot ? '-人像' : '') + '.png'
      link.click()
      exportFailed(false)
    } catch {
      exportFailed(true)
    }
  }
  const angle = (n: number) => {
    turn((n * Math.PI) / 180)
    tip(0.035)
  }
  const viewHeight = wide ? bound(height - 226, 411, 628) : bound(height * 0.48, 294, 488)
  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          height: viewHeight,
          backgroundColor: '#e4e8de',
          borderRadius: 24,
          overflow: 'hidden',
        }}
      >
        <View
          style={[
            ui.flex,
            !failed && paintedVersion !== personal?.version && { opacity: 0 },
            Platform.OS === 'web' ? ({ touchAction: 'none', cursor: 'grab' } as any) : null,
          ]}
          onLayout={(e) => resize(e.nativeEvent.layout.width)}
          {...drag.panHandlers}
        >
          {failed ? (
            <Text accessibilityLiveRegion="polite" style={{ color: red, padding: 50 }}>
              三维渲染不可用，请检查图形加速后重试。
            </Text>
          ) : (
            <ViewGuard>
              <Canvas ready={ready} />
            </ViewGuard>
          )}
        </View>
        {picture && (
          <StudioPhoto
            key={picture.id}
            picture={picture}
            width={size}
            height={viewHeight}
            zoom={closeup ? displayZoom / upperZoom : displayZoom}
            focus={closeup ? (focus - upperFocus) * upperZoom : focus}
            onFailure={ai.rejectImage}
          />
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: 15, left: 15, gap: 3 }}>
          <Text style={{ color: '#526854', fontWeight: '600', fontSize: 13 }}>
            {!viewing
              ? '换装中…'
              : inspect
              ? (isClay(model) ? '基础白模' : personal?.fit ? '本人脸模' : personal ? '自选预设' : '默认脸模')
              : look.length
              ? look.length + ' 件上身'
              : isClay(model)
              ? '基础白模'
              : '基础着装'}
          </Text>
          <Text style={{ fontSize: 12, color: '#566959' }}>{degrees}°</Text>
        </View>
        <View style={{ position: 'absolute', top: 12, right: 10, gap: 7 }}>
          {(
            [
              [
                '放大',
                Plus,
                () => {
                  if (headshot) return scale((z) => Math.min(5, z + 0.5))
                  detail(false)
                  scale((z) => Math.min((portrait ? 2 : z) + 0.5, inspect ? 5.1 : 4.5))
                },
              ],
              [
                '缩小',
                Minus,
                () => {
                  if (headshot) return scale((z) => (z <= 2.5 ? 1 : z - 0.5))
                  detail(false)
                  scale((z) => Math.max(inspect ? 2.9 : 1, (portrait ? 2 : z) - 0.5))
                },
              ],
              [
                '复位',
                ScanLine,
                () => {
                  detail(false)
                  angle(0)
                  scale(inspect ? 4.35 : 1)
                },
              ],
            ] as const
          ).map(([name, Icon, on]) => (
            <Hit
              key={name}
              label={name}
              on={on}
              style={[ui.icon, { width: 38, height: 38, backgroundColor: '#fffffbd9' }]}
            >
              <Icon size={17} color={ink} />
            </Hit>
          ))}
        </View>
        <View style={{ position: 'absolute', top: 70, left: 10, gap: 6 }}>
          {(['女模', '男模', '白模'] as const).map((m) => (
            <Hit
              key={m}
              label={m}
              selected={m === selectedModel}
              on={() => setModel(m === '白模' ? clayModel(model) : m)}
              style={{
                minHeight: 37,
                paddingHorizontal: 10,
                borderRadius: 18,
                backgroundColor: m === selectedModel ? green : '#ffffffc9',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: m === selectedModel ? paper : ink,
                  fontWeight: '600',
                }}
              >
                {m}
              </Text>
            </Hit>
          ))}
        </View>
        {ai.job && !inlineProgress ? (
          <LocalProgress key={ai.job.id} job={ai.job} />
        ) : (
          <Text
            pointerEvents="none"
            style={{ position: 'absolute', bottom: 14, left: 14, color: '#435b49', fontSize: 11 }}
          >
            {picture
              ? picture.title
              : dragging
              ? '旋转中'
              : refined === shot
              ? '3D 精渲'
              : '3D 预览'}
          </Text>
        )}
        {portrait && !inspect && (
          <Hit
            label={headshot ? '返回上身' : '人像特写'}
            on={() => scale(headshot ? 1 : 4.5)}
            style={{
              position: 'absolute',
              bottom: 10,
              right: 82,
              paddingHorizontal: 10,
              borderRadius: 20,
              minHeight: 38,
              backgroundColor: headshot ? green : '#ffffffcf',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 12, color: headshot ? paper : ink }}>
              {headshot ? '返回上身' : '人像特写'}
            </Text>
          </Hit>
        )}
        {!inspect && (
          <Hit
            label={portrait ? '看全身' : '看上身'}
            on={() => {
              detail(!portrait)
              scale(1)
            }}
            style={{
              position: 'absolute',
              bottom: 10,
              right: 10,
              paddingHorizontal: 10,
              borderRadius: 20,
              minHeight: 38,
              backgroundColor: '#ffffffcf',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 12, color: ink }}>{portrait ? '看全身' : '看上身'}</Text>
          </Hit>
        )}
      </View>
      <View style={ui.between}>
        <Hit label="左转" on={() => turn((y) => y - Math.PI / 6)} style={ui.icon}>
          <RotateCcw size={19} color={green} />
        </Hit>
        {['正面', '侧面', '背面'].map((name, i) => (
          <Hit
            label={name}
            on={() => angle(i * 90)}
            key={name}
            selected={degrees === i * 90}
            style={{ minHeight: 39, minWidth: 42, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text
              style={{
                fontSize: 14,
                color: degrees === i * 90 ? green : ink,
                fontWeight: degrees === i * 90 ? '700' : '400',
              }}
            >
              {name}
            </Text>
          </Hit>
        ))}
        <Hit label="右转" on={() => turn((y) => y + Math.PI / 6)} style={ui.icon}>
          <RotateCw size={19} color={green} />
        </Hit>
      </View>
      {fitting && (
        <View style={[ui.between, { gap: 10 }]}>
          {ai.job && inlineProgress ? (
            <LocalProgress key={ai.job.id} job={ai.job} inline />
          ) : (
            <Text style={[ui.sub, ui.flex]} accessibilityLiveRegion="polite">
              {!auto ? '仅显示 3D 模特' : status || '拖动旋转，停稳后精渲当前视角'}
            </Text>
          )}
          {ai.canCompare && <Link text={picture ? '看原模型' : '看棚拍'} on={ai.toggle} />}
          {Platform.OS === 'web' &&
            auto &&
            viewing &&
            !ai.failed &&
            refined === shot &&
            ctx?.canCapture() && (
              <Link text={picture ? '保存棚拍图' : '保存精渲图'} on={saveView} />
            )}
          <Link text={auto ? '关闭精渲' : '开启精渲'} on={() => enable(!auto)} />
        </View>
      )}
      {ai.available && (
        <View style={{ gap: 5 }}>
          <View
            style={{ flexDirection: 'row', backgroundColor: fog, padding: 3, borderRadius: 16 }}
          >
            {(Object.keys(photoModes) as (keyof typeof photoModes)[]).map((key) => (
              <Hit
                key={key}
                label={photoModes[key]}
                selected={key === mode}
                on={() => setMode(key)}
                style={{
                  flex: 1,
                  minHeight: 34,
                  borderRadius: 13,
                  justifyContent: 'center',
                  alignItems: 'center',
                  backgroundColor: key === mode ? green : undefined,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: key === mode ? '600' : '400',
                    color: key === mode ? paper : ink,
                  }}
                >
                  {photoModes[key]}
                </Text>
              </Hit>
            ))}
          </View>
          <View style={[ui.between, { gap: 8 }]}>
            <Text style={[ui.sub, ui.flex, { fontSize: 12 }]}>
              {ai.job
                ? '可先去逛衣柜或切换标签，别关闭网页'
                : mode === 'fast'
                  ? '快速看搭配，查看织纹可选「自然棚拍」'
                  : mode === 'natural'
                    ? '高清重绘，面孔和衣物细节可能变化'
                    : '降低重绘强度，尽量保留原始剪裁和纹理'}
            </Text>
            {ai.job ? (
              <Link text="取消生成" on={ai.cancel} />
            ) : (ai.canCompare || ai.failed) && (
              <Link text="重新生成" on={ai.regenerate} />
            )}
          </View>
        </View>
      )}
      {exportError && <Text style={{ color: red }}>精渲图导出失败，请稍后重试。</Text>}
      {!!state?.missing.length && (
        <Text style={{ color: red }} accessibilityLiveRegion="polite">
          {state.missing.join('、')} 的纹理读取失败，暂用单色版型。
        </Text>
      )}
    </View>
  )
}

const cm = (n: number) => Math.round(n * 10) / 10
function fitDetail(figure: ReturnType<typeof proportions>, item?: Garment) {
  if (!item || item.slot === '鞋履' || item.slot === '包袋') return ''
  const { ease } = garmentFit(figure, item)
  const zones: ['胸' | '腰' | '臀', number][] =
    item.slot === '下装'
      ? [
          ['腰', ease.waist],
          ['臀', ease.hip],
        ]
      : item.slot === '连衣裙'
      ? [
          ['胸', ease.chest],
          ['腰', ease.waist],
          ['臀', ease.hip],
        ]
      : [
          ['胸', ease.chest],
          ['腰', ease.waist],
        ]
  return zones
    .map(
      ([part, value]) =>
        part + '部' + (value < -0.1 ? '拉伸' : value < 4 ? '贴身' : value < 13 ? '合身' : '宽松'),
    )
    .join(' · ')
}

export function FittingRoom({
  camera,
  model,
  setModel,
  data,
  look,
  change,
  upload,
  back,
  settings,
  portrait,
  save,
  saved,
}: Props) {
  const wide = useWindowDimensions().width >= 840
  const [active, select] = useState<Slot>(
    camera?.current?.active ??
      (look[look.length - 1]?.owned ? look[look.length - 1].slot : (look[0]?.slot ?? '上衣')),
  )
  // 体型设置会卸载试衣页，恢复穿搭所需的信息随本次试穿镜头保留。
  const [previous, remember] = useState(camera?.current?.restore)
  const current = look.find((g) => g.slot === active)
  const items = [...data.closet, ...goods].filter((g) => g.slot === active && !g.laundry)
  const takeOff = () => change(look.filter((g) => g.slot !== active))
  const reset = () => {
    if (look.length) {
      const restore = { look, model }
      remember(restore)
      if (camera?.current) camera.current.restore = restore
      setModel(clayModel(model))
      change([])
    } else if (previous) {
      setModel(previous.model)
      change(previous.look)
      remember(undefined)
      if (camera?.current) camera.current.restore = undefined
    }
  }
  const shape = useMemo(
    () => proportions(figureProfile(data.profile, model), data.scans),
    [data.profile, model, data.scans],
  )
  const feedback = fitDetail(shape, current)
  const names = look.map((g) => g.name).join('、')
  return (
    <View style={{ gap: 11 }}>
      <Title
        text="3D 试衣间"
        back={back}
        extra={
          <View style={ui.row}>
            <Link text={Platform.OS === 'web' ? '照片建脸' : '脸型发型'} on={portrait} />
            <Link text="体型设置" on={settings} />
          </View>
        }
      />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 35 : 7 }}>
        <View style={wide ? { flex: 1.12 } : null}>
          <Viewer fitting {...{ camera, data, look, wide, active, model, setModel }} />
        </View>
        <View style={[wide && ui.flex, { gap: 14 }]}>
          <View style={ui.between}>
            <Btn
              on={upload}
              style={{ minHeight: 44, paddingHorizontal: 14 }}
              icon={<Camera color="white" size={18} />}
            >
              拍照或选图换装
            </Btn>
            <View style={[ui.row, { gap: 9 }]}>
              {(!!look.length || !!previous) && (
                <Link text={look.length ? '换回白模' : '恢复穿搭'} on={reset} />
              )}
              <Hit
                label={saved ? '取消收藏试穿' : '收藏试穿'}
                on={save}
                disabled={!look.length}
                selected={saved}
                style={[ui.icon, { backgroundColor: fog }]}
              >
                <Heart color={green} size={19} fill={saved ? green : 'transparent'} />
              </Hit>
            </View>
          </View>
          <View style={[ui.between, { gap: 3 }]}>
            {slots.map((slot) => {
              const wearing = look.some((x) => x.slot === slot)
              return (
                <Hit
                  key={slot}
                  label={slot}
                  selected={slot === active}
                  on={() => select(slot)}
                  style={{
                    alignItems: 'center',
                    borderRadius: 14,
                    flex: slot === '连衣裙' ? 1.36 : 1,
                    justifyContent: 'center',
                    minHeight: 44,
                    backgroundColor: slot === active ? green : wearing ? '#e7efdf' : '#f4f3ed',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '500',
                      color: active === slot ? 'white' : ink,
                    }}
                  >
                    {slot}
                  </Text>
                  {wearing && (
                    <View
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: 2,
                        position: 'absolute',
                        bottom: 5,
                        backgroundColor: active === slot ? paper : green,
                      }}
                    />
                  )}
                </Hit>
              )
            })}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            key={active}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: 9 }}
          >
            {items.map((g) => {
              const selected = current?.id === g.id
              return (
                <Hit
                  key={g.id}
                  label={(selected ? '脱下' : '穿上') + g.name + (g.owned ? ' · 我的' : '')}
                  selected={selected}
                  on={() => (selected ? takeOff() : change(dress(look, g)))}
                  style={{ width: wide ? 103 : 89, gap: 6 }}
                >
                  <ItemImage
                    g={g}
                    style={{
                      width: '100%',
                      height: wide ? 121 : 95,
                      borderRadius: 16,
                      backgroundColor: selected ? '#eaf1e6' : '#f2f1ea',
                      padding: 8,
                      borderWidth: 1.5,
                      borderColor: selected ? green : 'transparent',
                    }}
                  />
                  <Text numberOfLines={1} style={{ fontSize: 12, color: ink, textAlign: 'center' }}>
                    {g.name}
                  </Text>
                  {selected && (
                    <View
                      style={{
                        position: 'absolute',
                        right: 5,
                        top: 5,
                        backgroundColor: green,
                        borderRadius: 11,
                        padding: 3,
                      }}
                    >
                      <Check size={12} color="white" />
                    </View>
                  )}
                  {g.owned && (
                    <Text
                      style={{
                        position: 'absolute',
                        bottom: 24,
                        left: 5,
                        color: green,
                        fontSize: 11,
                        backgroundColor: paper,
                        borderRadius: 6,
                        padding: 3,
                      }}
                    >
                      我的
                    </Text>
                  )}
                </Hit>
              )
            })}
          </ScrollView>
          <View style={ui.between}>
            <Text style={[ui.sub, ui.flex]} numberOfLines={2}>
              {current
                ? patternOf(current) + ' · ' + current.color + ' · ' + current.fabric
                : active === '连衣裙'
                ? '换上连衣裙会替换上衣和下装'
                : '选择单品，或拍下自己的衣服'}
            </Text>
            {!!current && (
              <Hit
                label={'移除' + active}
                on={takeOff}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 }}
              >
                <X size={14} color={green} />
                <Text style={{ color: green, fontSize: 13 }}>移除{active}</Text>
              </Hit>
            )}
          </View>

          <Text style={ui.t} accessibilityLiveRegion="polite">
            {names
              ? '已穿 · ' + names
              : isClay(model)
              ? '白模未穿戴单品'
              : '基础着装 · 选择一件衣服开始试穿'}
          </Text>
          <View style={{ gap: 6, borderRadius: 16, padding: 14, backgroundColor: fog }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: ink }}>
              胸围 {cm(shape.fit.chest)} · 腰围 {cm(shape.fit.waist)} · 臀围 {cm(shape.fit.hip)} cm
            </Text>
            {feedback ? (
              <Text style={{ fontSize: 13, color: green }}>
                {active}模拟 · {feedback}
              </Text>
            ) : null}
            <Text style={ui.sub}>按参考版型模拟，实际松量以成衣测量为准。</Text>
          </View>
        </View>
      </View>
    </View>
  )
}
