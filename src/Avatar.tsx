import React, { useMemo, useEffect, useState, useRef } from 'react'
import { View, Text, Platform, PanResponder, TextInput, useWindowDimensions } from 'react-native'
import { GLView, type ExpoWebGLRenderingContext as GL } from 'expo-gl'
import * as Documents from 'expo-document-picker'
import { File } from 'expo-file-system'
import { parseSplat, type Cloud } from './splats'
import { splatLayer } from './splatLayer'
import { figureProfile, isMale, type Model } from './human'
import type { Garment } from './engine'
import { proportions } from './tailor'
import { Viewer, type FittingCamera } from './FittingRoom'
import { PortraitSettings } from './FaceModel'
import { pick, releasePickedURL } from './media'
import { sections } from './vision'
import { Btn, Link, Title, Hit, ui, red, green, fog } from './ui'
import { measurements, type Data, type Scans, type Profile } from './store'
function renderer(gl: GL) {
  const layer = splatLayer(gl)
  gl.enable(gl.BLEND)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  return {
    draw(cloud: Cloud, yaw: number, pitch: number, zoom: number) {
      const w = gl.drawingBufferWidth,
        h = gl.drawingBufferHeight,
        scale = zoom * Math.min(h * 0.88, w * 1.4)
      gl.viewport(0, 0, w, h)
      gl.clearColor(0.928, 0.926, 0.9, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      layer.draw(cloud, yaw, pitch, scale, 0)
      gl.endFrameEXP()
    },
    dispose() {
      layer.dispose()
    },
  }
}
const Stage = React.memo(function Stage({ onGL }: { onGL: (gl: GL) => void }) {
  return <GLView onContextCreate={onGL} style={{ flex: 1 }} />
})
function ScanPreview({ cloud }: { cloud: Cloud }) {
  const [yaw, turn] = useState(0),
    [tilt, pitch] = useState(0),
    [zoom, scale] = useState(1)
  const [ctx, setCtx] = useState<ReturnType<typeof renderer>>(),
    [error, setError] = useState(false)
  const glReady = React.useCallback((gl: GL) => {
    try {
      setCtx(renderer(gl))
    } catch {
      setError(true)
    }
  }, [])
  useEffect(() => () => ctx?.dispose(), [ctx])
  useEffect(() => {
    if (!ctx) return
    const frame = requestAnimationFrame(() => {
      try {
        ctx.draw(cloud, yaw, tilt, zoom)
      } catch {
        setError(true)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [yaw, tilt, zoom, cloud, ctx])
  const camera = useRef([0, 0]),
    angles = useRef([yaw, tilt])
  angles.current = [yaw, tilt]
  const drag = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          camera.current = angles.current
        },
        onPanResponderMove: (_, g) => {
          turn(camera.current[0] + g.dx / 72)
          pitch(Math.max(-0.55, Math.min(0.55, camera.current[1] + g.dy / 160)))
        },
      }),
    [],
  )
  return (
    <>
      <Text style={ui.sub}>本次导入的高斯模型 · {cloud.count.toLocaleString()} 个高斯点</Text>
      <View
        style={
          {
            height: 396,
            borderRadius: 22,
            overflow: 'hidden',
            backgroundColor: '#eeede7',
            touchAction: 'none',
          } as any
        }
        {...drag.panHandlers}
      >
        {!error && <Stage onGL={glReady} />}
        {error && (
          <Text style={{ color: red, padding: 20 }}>
            当前设备无法使用 WebGL，请在支持硬件加速的设备上打开。
          </Text>
        )}
        <Text pointerEvents="none" style={[ui.sub, { position: 'absolute', bottom: 10, left: 14 }]}>
          拖动旋转　{Math.round(((((yaw * 180) / Math.PI) % 360) + 360) % 360)}°
        </Text>
      </View>
      <View style={ui.between}>
        <Link text="左转" on={() => turn(yaw - 0.6)} />
        <Link text="缩小" on={() => scale(Math.max(0.5, zoom - 0.15))} />
        <Link
          text="复位"
          on={() => {
            turn(0)
            scale(1)
            pitch(0)
          }}
        />
        <Link text="放大" on={() => scale(Math.min(2, zoom + 0.15))} />
        <Link text="右转" on={() => turn(yaw + 0.6)} />
      </View>
    </>
  )
}
export function measureSummary(profile: Profile, model: Model, scans: Scans) {
  const { fit } = proportions(figureProfile(profile, model), scans)
  const cm = (n: number) => Math.round(n * 10) / 10
  return `胸围 ${cm(fit.chest)} · 腰围 ${cm(fit.waist)} · 臀围 ${cm(fit.hip)} cm`
}

type FormProps = {
  model: Model
  draft: Profile
  change: (next: Profile) => void
  save: (next: Profile) => void
  scans?: Scans
  preview?: (next: Profile) => void
  expanded?: boolean
  children?: React.ReactNode
}

export function BodyForm({
  model,
  draft,
  change,
  save,
  preview,
  scans = {},
  expanded = true,
  children,
}: FormProps) {
  const defaults = figureProfile({}, model)
  const male = isMale(model)
  const presets = [
    {
      label: '窄身',
      values: male ? ['178', '39', '84', '68', '86', '82'] : ['168', '34', '75', '58', '82', '79'],
    },
    { label: '默认', values: measurements.map(() => '') },
    {
      label: '丰满',
      values: male
        ? ['178', '48', '115', '104', '119', '82']
        : ['168', '43', '106', '93', '112', '79'],
    },
  ]
  const fields = useRef<Record<string, React.ComponentRef<typeof TextInput> | null>>({})
  const [errors, setErrors] = useState<string[]>([])
  const valid = (value = '') =>
    !value || (/^\d+(?:\.\d+)?$/.test(value) && +value > 0 && +value < 300)
  const invalid = measurements.filter((name) => !valid(draft[name]))
  // 手动输入停顿后再刷新几何，避免每敲一次键就重建模型。
  useEffect(() => {
    if (!preview || !expanded || invalid.length) return
    const timer = setTimeout(() => preview(draft), 420)
    return () => clearTimeout(timer)
  }, [draft, preview, expanded, invalid.length])
  const submit = () => {
    setErrors(invalid)
    if (expanded && invalid.length) {
      fields.current[invalid[0]]?.focus()
      return
    }
    save(draft)
  }
  return (
    <View style={{ gap: 12 }}>
      <Text style={ui.h}>体型示例</Text>
      <View style={ui.row}>
        {presets.map(({ label, values }) => {
          const selected = measurements.every((m, i) => (draft[m] || '') === values[i])
          return (
            <Hit
              key={label}
              label={label}
              selected={selected}
              style={[
                ui.flex,
                ui.tile,
                { minHeight: 48, padding: 8, backgroundColor: selected ? green : fog },
              ]}
              on={() => {
                // 预设只替换六项尺寸，保留偏好和已有的扫描数据。
                const next = { ...draft }
                measurements.forEach((m, i) => {
                  next[m] = values[i]
                })
                setErrors([])
                change(next)
                preview?.(next)
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: '600', color: selected ? 'white' : green }}>
                {selected ? '✓ ' : ''}
                {label}
              </Text>
            </Hit>
          )
        })}
      </View>
      {expanded ? (
        <>
          <Text style={ui.sub}>尺寸单位为厘米，可填小数。留空时使用当前模特的默认值。</Text>
          <View style={[ui.wrap, { alignItems: 'flex-start', justifyContent: 'space-between' }]}>
            {measurements.map((name, i) => {
              const error = errors.includes(name)
              const tip = '请输入大于 0 且小于 300 的厘米数'
              const errorId = 'measurement-error-' + i
              return (
                <View key={name} style={{ gap: 5, width: '48%' }}>
                  <Text style={ui.sub}>{name}</Text>
                  <TextInput
                    ref={(node) => {
                      fields.current[name] = node
                    }}
                    value={draft[name] || ''}
                    placeholder={defaults[name]}
                    placeholderTextColor="#80887e"
                    keyboardType="decimal-pad"
                    inputMode="decimal"
                    autoCorrect={false}
                    maxLength={8}
                    accessibilityLabel={name}
                    accessibilityHint={error ? tip : '单位为厘米'}
                    {...(Platform.OS === 'web'
                      ? { 'aria-invalid': error, 'aria-describedby': error ? errorId : undefined }
                      : {})}
                    style={[
                      ui.input,
                      { minHeight: 48, fontSize: 16 },
                      error && { borderWidth: 1, borderColor: red },
                    ]}
                    onChangeText={(text) => {
                      const value = text.trim().replace('。', '.').replace(',', '.')
                      change({ ...draft, [name]: value })
                      if (error && valid(value)) setErrors((prev) => prev.filter((m) => m !== name))
                    }}
                    onBlur={() => {
                      if (!valid(draft[name]))
                        setErrors((prev) => (prev.includes(name) ? prev : [...prev, name]))
                      else if (!invalid.length) preview?.(draft)
                    }}
                  />
                  {error && (
                    <Text nativeID={errorId} style={[ui.sub, { color: red }]}>
                      {tip}
                    </Text>
                  )}
                </View>
              )
            })}
          </View>
        </>
      ) : (
        <Text style={ui.t}>预览 · {measureSummary(draft, model, scans)}</Text>
      )}
      {children}
      <Btn on={submit}>{expanded ? '保存档案' : '应用到试衣间'}</Btn>
    </View>
  )
}

export function Avatar({
  person,
  setPerson,
  look,
  camera,
  save,
  data,
  update,
  back,
  notify,
}: {
  person: Model
  setPerson: (mode: Model) => void
  look: Garment[]
  camera: React.RefObject<FittingCamera | undefined>
  save: (next: Profile) => void
  data: Data
  update: (s: Scans) => void
  back: () => void
  notify: (t: string) => void
}) {
  const [model, setModel] = useState<Cloud>()
  const [draft, setDraft] = useState(data.profile)
  const [preview, setPreview] = useState(data.profile)
  const [editing, edit] = useState(false)
  const wide = useWindowDimensions().width >= 840
  // 选图或读文件期间可能已离开并清空资料，禁止旧页面再写回档案。
  const alive = useRef(true)
  React.useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function image(key: 'front' | 'side') {
    try {
      const a = await pick(false, 420)
      if (!a || !alive.current) return
      const profile = sections(a.raw)
      update({ ...data.scans, [key]: profile })
      setModel(undefined)
      notify('已在本机提取截面数据')
    } catch (e) {
      if (alive.current) notify((e as Error).message)
    }
  }
  async function load() {
    try {
      const r = await Documents.getDocumentAsync({ base64: false, copyToCacheDirectory: true })
      if (r.canceled) return
      const a = r.assets[0]
      // Web 直接从 File 读取，不需要选择器额外创建的临时地址。
      releasePickedURL(a.uri)
      if (!alive.current) return
      if (!a.name.toLowerCase().endsWith('.splat') || !a.size || a.size > 19200000)
        throw Error('请选择不超过 19.2 MB 的 .splat 文件')
      const bytes =
        Platform.OS === 'web'
          ? new Uint8Array(await a.file!.arrayBuffer())
          : await new File(a.uri).bytes()
      if (alive.current) setModel(parseSplat(bytes))
    } catch (e) {
      if (alive.current) notify((e as Error).message)
    }
  }
  return (
    <View style={ui.stack}>
      <Title
        text="体型与扫描"
        back={back}
        extra={!editing && !model ? <Link text="编辑尺寸" on={() => edit(true)} /> : undefined}
      />
      {model ? (
        <>
          <ScanPreview cloud={model} />
          <Link text="返回试穿模特" on={() => setModel(undefined)} />
        </>
      ) : (
        <View style={{ flexDirection: wide ? 'row' : 'column-reverse', gap: wide ? 30 : 14 }}>
          <View style={wide ? { flex: 1.12 } : undefined}>
            <Viewer
              model={person}
              setModel={setPerson}
              look={look}
              data={{ ...data, profile: preview }}
              active={camera.current?.active ?? '上衣'}
              wide={wide}
              camera={camera}
            />
          </View>
          <View style={[wide && ui.flex, { gap: 12 }]}>
            <Text style={ui.sub}>
              当前已应用 · {measureSummary(data.profile, person, data.scans)}
            </Text>
            <BodyForm
              model={person}
              draft={draft}
              change={setDraft}
              preview={setPreview}
              save={save}
              expanded={editing}
            />
            <Text style={ui.sub}>
              预览会随尺寸变化，保存后返回本套试穿。
              {data.scans.front || data.scans.side ? '未填写的围度会参考已有轮廓。' : ''}
            </Text>
          </View>
        </View>
      )}
      {!model && <PortraitSettings model={person} />}
      <Text style={ui.h}>采集轮廓</Text>
      <Text style={ui.sub}>
        请用浅色纯背景、合身衣物的本人全身照。只保留轮廓宽度和色彩采样。模型用于观察比例，不能用于量体，尚未接入环拍训练。
      </Text>
      <View style={ui.row}>
        <Btn style={ui.flex} alt on={() => image('front')}>
          {data.scans.front ? '更新正面照' : '选择正面照'}
        </Btn>
        <Btn style={ui.flex} alt on={() => image('side')}>
          {data.scans.side ? '更新侧面照' : '选择侧面照'}
        </Btn>
      </View>
      <Btn on={load}>导入 .splat 高斯模型</Btn>
      <Text style={ui.sub}>外部模型只在当前页面加载，按性能上限抽样显示。</Text>
      {(model || data.scans.front || data.scans.side) && (
        <Btn
          alt
          danger
          on={() => {
            update({})
            setModel(undefined)
          }}
        >
          清除轮廓和导入模型
        </Btn>
      )}
    </View>
  )
}
