import { patterns, patternOf, inferPattern, type Pattern } from './fitting'
import React, { useState } from 'react'
import { View, Image, Text, Platform } from 'react-native'
import { Camera, ImagePlus } from 'lucide-react-native'
import { categories, styles, type Garment, type Slot } from './engine'
import { pick, identify, splitImage, art } from './media'
import { Btn, Choice, Field, Link, Title, ui, red } from './ui'

type Selection = NonNullable<Awaited<ReturnType<typeof pick>>>
export function Import({
  initial,
  back,
  save,
  closet,
  stylePhoto,
  match,
  notify,
}: {
  initial?: Garment
  back: () => void
  save: (g: Garment, more: boolean, fit: boolean) => void
  closet: Garment[]
  stylePhoto: boolean
  match: (color: string, style: string) => void
  notify: (t: string) => void
}) {
  const [img, setImg] = useState<Selection>(),
    [part, setPart] = useState('整张'),
    [busy, setBusy] = useState(false)
  const [slot, setSlot] = useState<Slot>(initial?.slot ?? '上衣'),
    [name, setName] = useState(initial?.name ?? ''),
    [fabric, setFabric] = useState(initial?.fabric === '未知' ? '' : (initial?.fabric ?? ''))
  const [pattern, setPattern] = useState<Pattern>(initial ? patternOf(initial) : '长袖')
  const [color, setColor] = useState(initial?.color ?? ''),
    [style, setStyle] = useState(initial?.style.split(' ')[0] ?? '极简'),
    [photo, setPhoto] = useState(initial?.photo),
    [weak, setWeak] = useState(false)
  const [mode, setMode] = useState('标准'),
    [dup, setDup] = useState(false)
  const fitAction = (
    <Btn disabled={!!initial?.laundry} on={() => commit(false, true)}>
      {dup ? '确认并试穿' : '保存并 3D 试穿'}
    </Btn>
  )
  const parts = ['整张', '左半', '右半', '上半', '下半']
  function analyze(a: Selection, p: string, m: string) {
    setMode(m)
    setPart(p)
    setDup(false)
    try {
      const info = identify(
        splitImage(a.raw, parts.indexOf(p)),
        m === '保留原图' ? 23 : m === '标准' ? 24 : m === '轻度' ? 10 : 43,
      )
      setPhoto(m === '保留原图' ? a.uri : info.photo)
      setColor(info.color)
      setSlot(info.ref.slot)
      setPattern(info.pattern)
      setName(info.ref.name)
      setWeak(info.uncertain)
      setStyle(info.ref.style.split(' ')[0])
      setFabric('')
    } catch {
      setPhoto(a.uri)
      setName('')
      setColor('')
      setFabric('')
      setWeak(true)
    }
  }
  async function choose(camera: boolean) {
    setBusy(true)
    try {
      const a = await pick(camera, 340)
      if (a) {
        setImg(a)
        analyze(a, '整张', '标准')
      }
    } catch {
      notify('图片读取失败，请换一张清晰照片或检查权限')
    } finally {
      setBusy(false)
    }
  }
  function commit(more: boolean, fit = false) {
    if (!name.trim() || !color.trim()) return notify('请填写单品名称和颜色')
    const row: Garment = {
      ...initial,
      id: initial?.id ?? 'w' + Date.now(),
      owned: true,
      slot,
      pattern,
      name: name.trim(),
      color: color.trim(),
      style,
      cut: initial?.cut ?? '通用',
      fabric: fabric.trim() || '未知',
      price: 0,
      photo,
      source: fabric.trim() ? '用户确认' : '待核实',
    }
    if (
      !dup &&
      closet.some(
        (x) =>
          x.id !== row.id &&
          ((x.photo && x.photo === row.photo) || (x.name === row.name && x.color === row.color)),
      )
    ) {
      setDup(true)
      return
    }
    save(row, more, fit)
    if (more) {
      setDup(false)
      setName('')
      setFabric('')
      setColor('')
    }
  }
  return (
    <View style={ui.stack}>
      <Title text={stylePhoto ? '从参考图找搭配' : initial ? '编辑单品' : '拍照入柜'} back={back} />
      <Text style={ui.sub}>
        {stylePhoto
          ? '提取图片中的主要色调和相似款风格，可在推荐结果中试穿。'
          : '单件平铺、纯色背景效果最好。多件照片可分区逐件确认。'}{' '}
        照片只在本机处理。
      </Text>
      {photo || initial ? (
        <View style={ui.row}>
          {img && (
            <Image
              source={{ uri: img.uri }}
              style={{ width: '46%', height: 210, borderRadius: 15 }}
              resizeMode="contain"
            />
          )}
          <Image
            source={photo ? { uri: photo } : art(initial!)}
            style={{ flex: 1, height: 210, backgroundColor: '#efeee9', borderRadius: 15 }}
            resizeMode="contain"
          />
        </View>
      ) : (
        <View style={ui.block}>
          <Text style={ui.h}>选择一张清晰照片</Text>
          <Text style={ui.sub}>将衣物完整放入画面，尽量避开手部、强光和复杂背景。</Text>
        </View>
      )}
      <View style={ui.row}>
        <Btn
          style={ui.flex}
          disabled={busy}
          icon={<ImagePlus color="white" size={18} />}
          on={() => choose(false)}
        >
          {busy ? '处理中…' : '选择照片'}
        </Btn>
        {Platform.OS !== 'web' && (
          <Btn alt icon={<Camera size={18} />} on={() => choose(true)}>
            拍照
          </Btn>
        )}
      </View>
      {!!img && !stylePhoto && name.trim() !== '' && color.trim() !== '' && (
        <View style={ui.between}>
          <View style={ui.flex}>
            <Text style={ui.t}>
              {slot} · {pattern}
            </Text>
            <Text style={ui.sub}>{dup ? '已有相似衣物，请核对' : '下方可修正版型'}</Text>
          </View>
          {fitAction}
        </View>
      )}
      {img && (
        <>
          <Choice options={parts} value={part} on={(p) => analyze(img, p, mode)} />
          {!stylePhoto && (
            <Choice
              options={['轻度', '标准', '加强', '保留原图']}
              value={mode}
              on={(m) => analyze(img, part, m)}
            />
          )}
          <Text style={[ui.sub, weak && { color: red }]}>
            {weak ? '轮廓不够清晰，请手动核对或换背景。' : '按轮廓与色彩匹配样例，结果可修改。'}
          </Text>
        </>
      )}
      {(initial || img) && (
        <>
          {!stylePhoto && (
            <>
              <Text style={ui.h}>试穿部位</Text>
              <Choice
                options={categories}
                value={slot}
                on={(s) => {
                  setSlot(s)
                  setPattern(inferPattern(s, name))
                }}
              />
              <Text style={ui.sub}>3D 版型 · 可按衣物实物修正</Text>
              <Choice<Pattern> options={patterns[slot]} value={pattern} on={setPattern} />
              <Field label="单品名称" value={name} on={setName} placeholder="例如 直筒牛仔裤" />
            </>
          )}
          <Field label="主要颜色" value={color} on={setColor} />
          {!stylePhoto && (
            <Field
              label="面料成分（按水洗标填写，可留空）"
              value={fabric}
              on={setFabric}
              placeholder="未知"
            />
          )}
          <Choice options={styles} value={style} on={setStyle} />
          {dup && <Text style={{ color: red }}>衣柜里有相似单品，请确认是否为另一件。</Text>}
          {stylePhoto ? (
            <Btn on={() => match(color, style)}>按这个风格搭配</Btn>
          ) : (
            <>
              {img ? (
                <Btn disabled={!!initial?.laundry} on={() => commit(false, true)}>
                  {dup ? '确认是另一件并试穿' : '保存修改并试穿'}
                </Btn>
              ) : (
                fitAction
              )}
              <Btn alt on={() => commit(false)}>
                {dup ? '确认是另一件' : initial ? '保存修改' : '确认入柜'}
              </Btn>
              {img && !initial && <Link text="入柜并继续选同图另一件" on={() => commit(true)} />}
            </>
          )}
        </>
      )}
    </View>
  )
}