import { figureProfile, type Model } from './src/human'
import { proportions } from './src/tailor'
import { sceneKey } from './src/studioCache'
import { cancelStudio, studioTask, subscribeStudio } from './src/studioJobs'
import React, { useEffect, useRef, useState } from 'react'
import {
  Platform,
  StatusBar,
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  useWindowDimensions,
  BackHandler,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import {
  CalendarDays,
  SlidersHorizontal,
  Layers3,
  Shirt,
  Plus,
  UserRound,
  Heart,
  Box,
  ArrowRight,
  LockKeyhole,
  LockKeyholeOpen,
  ChevronRight,
  X,
} from 'lucide-react-native'
import {
  Btn,
  Title,
  Link,
  Hit,
  ui,
  green,
  paper,
  red,
  ink,
  subtle,
  Choice,
  ItemImage,
  ItemLine,
  Field,
  fog,
} from './src/ui'
import { Import } from './src/Import'
import { Story } from './src/Look'
import { FaceContext, PortraitSettings } from './src/FaceModel'
import { clearStudioCache } from './src/StudioPhoto'
import { FittingRoom, Viewer, type FittingCamera } from './src/FittingRoom'
import { dress } from './src/fitting'
import { Wordmark, Daisy } from './src/Brand'
import { Avatar, BodyForm, measureSummary } from './src/Avatar'
import { Filters, Pricing } from './src/Shop'
import {
  categories,
  combine,
  compatible,
  defaults,
  edits,
  goods,
  isoDay,
  keyOf,
  marketLook,
  total,
  yuan,
  type Criteria,
  type Garment,
} from './src/engine'
import { empty, restore, persist, type Data } from './src/store'

const tabs = ['今日', '搭配', '衣柜', '我的'] as const
const icons = [CalendarDays, Layers3, Shirt, UserRound]
type Page =
  | (typeof tabs)[number]
  | '详情'
  | '单品'
  | '编辑'
  | '添加'
  | '灵感'
  | '试穿'
  | '模特'
  | '脸模'
  | '档案'
  | '收藏'
  | '删除'
  | '清空'
  | '结果'
  | '换件'
  | '记录'
type Frame = { page: Page; g?: Garment }
const hitColor = (b: boolean) => (b ? green : '#858b85')
const dateLabel = () => {
  const d = new Date()
  return d.getMonth() + 1 + '月' + d.getDate() + '日  星期' + '日一二三四五六'[d.getDay()]
}
const demo = () =>
  edits
    .flatMap((e) => e.ids)
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => ({ ...goods[i], id: 'w' + i, owned: true, source: '体验衣柜' }))
function StudioReturn({ resume, dismiss }: { resume: () => void; dismiss: () => void }) {
  const current = React.useSyncExternalStore(subscribeStudio, studioTask, studioTask)
  if (!current?.background) return null
  const running = current.phase === 'running'
  const label = running
    ? '试穿图正在生成'
    : current.phase === 'done'
      ? '试穿图已生成'
      : '试穿图生成失败'
  return (
    <View style={[ui.between, { backgroundColor: fog, paddingHorizontal: 16, gap: 0 }]}>
      <Hit label="返回试衣间" on={resume} style={[ui.row, ui.flex, { minHeight: 48 }]}>
        {running ? (
          <ActivityIndicator size="small" color={green} />
        ) : (
          <Box size={18} color={green} />
        )}
        <Text accessibilityLiveRegion="polite" style={[ui.sub, { color: ink }]}>
          {label}
        </Text>
        <Text style={{ color: green, fontSize: 13, fontWeight: '600' }}>
          {running ? '查看进度' : current.phase === 'done' ? '查看成图' : '返回试衣间'} ›
        </Text>
      </Hit>
      <Hit label={running ? '取消生成' : '关闭试穿提示'} on={dismiss} style={ui.icon}>
        {running ? <Text style={ui.sub}>取消</Text> : <X size={16} color={subtle} />}
      </Hit>
    </View>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  )
}
function Main() {
  const [faces, setFaces] = useState<React.ContextType<typeof FaceContext>['faces']>({})
  const session = React.useMemo(() => ({ faces, setFaces }), [faces])
  const { width } = useWindowDimensions(),
    wide = width >= 840
  const [stack, nav] = useState<Frame[]>([{ page: '今日' }]),
    { page, g } = stack[stack.length - 1]
  const active = stack[0].page
  const [data, setData] = useState<Data>(empty),
    [ready, setReady] = useState(false),
    [error, setError] = useState('')
  const [prefs, changePrefs] = useState<Criteria>(defaults),
    [applied, apply] = useState<Criteria>(defaults)
  const [pins, pin] = useState<Garment[]>([]),
    [selection, choose] = useState(marketLook(0)),
    [today, todayIndex] = useState(0)
  const [feed, setFeed] = useState<Garment[][]>([]),
    [source, setSource] = useState('编辑精选')
  const [cat, filter] = useState('全部'),
    [query, search] = useState(''),
    [msg, message] = useState(''),
    [warning, warn] = useState('')
  const [model, setModel] = useState<Model>('女模')
  const [fitIds, setFitIds] = useState<string[]>([])
  const [draft, setDraft] = useState(data.profile)
  const fittingFrame = stack.find((frame) => frame.page === '试穿')
  const camera = useRef<FittingCamera | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    scroll = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const toast = (t: string) => {
    clearTimeout(timer.current)
    message(t)
    timer.current = setTimeout(() => message(''), 1900)
  }
  useEffect(() => {
    restore()
      .then((d) => {
        setData(d)
        changePrefs({
          ...defaults,
          style: d.profile.风格 || defaults.style,
          temp: d.profile.体感 || defaults.temp,
          avoid: d.profile.排除 || '',
        })
        setReady(true)
      })
      .catch(() => setError('读取本机资料失败，请检查应用存储后重新打开。'))
    return () => clearTimeout(timer.current)
  }, [])
  function write(change: Partial<Data>) {
    const d = { ...data, ...change }
    setData(d)
    persist(d)
      .then(() => setError(''))
      .catch(() => setError('本机存储空间不足，本次变更未保存。请删除部分照片腾出空间。'))
  }
  const open = (page: Page, g?: Garment) => nav((s) => [...s, { page, g }])
  function go(page: Page) {
    nav([{ page }])
    warn('')
    filter('全部')
    search('')
  }
  function pop() {
    nav((s) => (s.length > 1 ? s.slice(0, -1) : [{ page: '今日' }]))
  }
  const toItem = (x: Garment) => open('单品', x)
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false })
  }, [stack])
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length <= 1) return false
      pop()
      return true
    })
    return () => sub.remove()
  }, [stack])
  const all = [...goods, ...data.closet]
  const resolve = (ids: string[]) =>
    ids.map((id) => all.find((t) => t.id === id)).filter((x): x is Garment => !!x)
  const fitted = React.useMemo(
    () =>
      resolve(fitIds)
        .filter((g) => !g.laundry)
        .reduce<Garment[]>(dress, []),
    [fitIds, data.closet],
  )
  // 只有尚待查看的后台试穿保留原机位。删除衣物或修改体型后不能跳回旧画面。
  function dismissStudio() {
    camera.current = undefined
    cancelStudio()
  }
  React.useLayoutEffect(() => {
    if (fittingFrame) return
    const current = studioTask()
    if (!current?.background) {
      camera.current = undefined
      return
    }
    const figure = proportions(figureProfile(data.profile, model), data.scans)
    if (current.room !== sceneKey(model, figure, fitted)) dismissStudio()
  }, [fittingFrame, model, data.profile, data.scans, fitted])
  function tryItem(item: Garment) {
    setFitIds(dress(fitted, item).map((t) => t.id))
    if (stack[stack.length - 2]?.page === '试穿') pop()
    else if (page === '添加' || page === '编辑') nav((s) => [...s.slice(0, -1), { page: '试穿' }])
    else open('试穿')
  }
  const validPins = resolve(pins.map((t) => t.id))
  const ownedCriteria: Criteria = {
    ...defaults,
    mode: '我的衣柜',
    budget: '',
    style: data.profile.风格 || '极简',
    temp: data.profile.体感 || '舒适',
    coat: data.profile.体感 === '偏冷' && data.closet.some((x) => x.slot === '外套' && !x.laundry),
    avoid: data.profile.排除 || '',
  }
  const closetLooks = React.useMemo(() => {
    const history = data.events.filter((e) => e.day !== isoDay())
    const outfits = [
      ...combine(ownedCriteria, data.closet, [], history).looks,
      ...combine({ ...ownedCriteria, dress: '连衣裙' }, data.closet, [], history).looks,
    ]
    const offset = new Date().getDate() % Math.min(2, outfits.length || 1)
    return [...outfits.slice(offset), ...outfits.slice(0, offset)]
  }, [data])
  const daily = closetLooks.length ? closetLooks : edits.map((_, i) => marketLook(i))
  const look = page === '今日' ? daily[today % daily.length] : resolve(selection.map((x) => x.id))
  const key = keyOf(look),
    saved = data.saved.some((s) => keyOf(resolve(s)) === key)
  const worn = data.events.some((e) => e.key === key && e.day === isoDay() && e.kind === 'wore')
  function showResults(rows: Garment[][], q: Criteria) {
    setFeed(rows)
    choose(rows[0])
    setSource(q.mode)
    apply(q)
    nav([{ page: '搭配' }, { page: '结果' }])
  }
  function submit() {
    const r = combine(prefs, data.closet, validPins, data.events)
    if (r.msg) {
      warn(r.msg)
      toast(r.msg)
      return
    }
    warn('')
    showResults(r.looks, prefs)
  }
  function toggle(p: Garment, redirect = false) {
    const has = validPins.some((x) => x.id === p.id)
    if (p.laundry) return toast('请先将单品恢复为可穿状态')
    const next = has
      ? validPins.filter((x) => x.id !== p.id)
      : [...validPins.filter((x) => x.slot !== p.slot), p]
    if (
      next.some((x) => x.slot === '连衣裙') &&
      next.some((x) => x.slot === '上衣' || x.slot === '下装')
    )
      return toast('请先解锁冲突的衣物')
    pin(next)
    warn('')
    if (!has) {
      const q = {
        ...prefs,
        mode:
          next.every((x) => x.owned) &&
          (prefs.mode === '我的衣柜' || (page === '今日' && closetLooks.length))
            ? ('我的衣柜' as const)
            : next.some((x) => x.owned)
            ? ('混合搭配' as const)
            : ('全新购搭' as const),
      }
      if (p.slot === '连衣裙') q.dress = '连衣裙'
      if (['上衣', '下装'].includes(p.slot)) q.dress = '上下装'
      if (p.slot === '外套') q.coat = true
      if (p.slot === '包袋') q.bag = true
      changePrefs(q)
      if (redirect) go('搭配')
    }
    toast(has ? '已解锁' : '已锁定，换一套时保留')
  }
  function cycle() {
    if (validPins.length) {
      const q =
        page === '今日'
          ? closetLooks.length && validPins.every((x) => x.owned)
            ? {
                ...ownedCriteria,
                dress: look.some((x) => x.slot === '连衣裙') ? '连衣裙' : '上下装',
              }
            : prefs
          : applied
      const r = combine(q, data.closet, validPins, data.events),
        other = r.looks.filter((x) => keyOf(x) !== key)
      if (other.length) showResults(other, q)
      else {
        go('搭配')
        warn(r.msg || '暂时没有其他组合，请放宽筛选条件')
      }
    } else if (page === '今日') todayIndex((t) => t + 1)
    else {
      const idx = feed.findIndex((x) => keyOf(x) === key)
      choose(feed[(idx + 1) % feed.length])
    }
    scroll.current?.scrollTo({ y: 0, animated: true })
  }
  function save() {
    write({
      saved: saved
        ? data.saved.filter((s) => keyOf(resolve(s)) !== key)
        : [look.map((x) => x.id), ...data.saved],
    })
    toast(saved ? '已取消收藏' : '已收藏这套搭配')
  }
  function wear() {
    if (worn) return toast('今天已记录过这套')
    write({
      events: [
        { key, day: isoDay(), kind: 'wore' as const, ids: look.map((x) => x.id) },
        ...data.events,
      ].slice(0, 90),
    })
    toast('已加入穿搭记录')
  }
  function jump(p: Page) {
    if (p === '试穿') setFitIds(look.map((t) => t.id))
    if (page === '今日') {
      choose(look)
      setSource(closetLooks.length ? '我的衣柜' : '编辑精选')
      apply(closetLooks.length ? ownedCriteria : { ...defaults, budget: '' })
    }
    open(p)
  }
  function swap(x: Garment) {
    const original = look.find((i) => i.slot === x.slot)
    if (!original || validPins.some((v) => v.slot === x.slot)) return toast('请先解锁该部位')
    const next = look.map((i) => (i.slot === x.slot ? x : i))
    if (!compatible(x, applied)) return toast('该单品不符合筛选条件')
    if (applied.budget && applied.mode !== '我的衣柜' && total(next) > Number(applied.budget) * 100)
      return toast('超出当前预算')
    choose(next)
    nav([{ page: '搭配' }, { page: '详情' }])
    toast('已替换该单品')
  }
  const unlocked = (slot: string) => !validPins.some((p) => p.slot === slot)
  function remove(x: Garment) {
    write({
      closet: data.closet.filter((i) => i.id !== x.id),
      saved: data.saved.filter((s) => !s.includes(x.id)),
      events: data.events.filter((e) => !e.ids.includes(x.id)),
    })
    pin(validPins.filter((i) => i.id !== x.id))
    go('衣柜')
    choose(marketLook(0))
  }
  const list = data.closet.filter(
    (x) =>
      (cat === '全部' || cat === x.slot) &&
      [x.name, x.fabric, x.color, x.style].join(' ').includes(query.trim()),
  )
  const home = page === '今日' || page === '结果'
  function pageContent(): React.ReactNode {
    if (home)
      return (
        <>
          <View style={ui.between}>
            <View style={ui.row}>
              {page === '结果' ? (
                <Title text="推荐搭配" back={pop} />
              ) : (
                <>
                  <Text style={ui.big}>今日穿搭</Text>
                </>
              )}
            </View>
            <View style={[ui.row, { gap: 6 }]}>
              {page === '今日' && (
                <Text style={[ui.sub, { letterSpacing: 0.3 }]}>{dateLabel()}</Text>
              )}
              <Hit
                label="筛选搭配"
                on={() => go('搭配')}
                style={[ui.icon, { width: 35, height: 35 }]}
              >
                <SlidersHorizontal size={18} color={green} strokeWidth={1.7} />
              </Hit>
            </View>
          </View>
          <Story
            {...{ wide, look, saved, save, worn, locked: validPins }}
            source={page === '今日' ? (closetLooks.length ? '我的衣柜' : '编辑精选') : source}
            next={cycle}
            canNext={(page === '今日' ? daily : feed).length > 1 || !!validPins.length}
            open={(x) => {
              if (page === '今日') {
                choose(look)
                apply(closetLooks.length ? ownedCriteria : { ...defaults, budget: '' })
              }
              toItem(x)
            }}
            tryOn={() => jump('试穿')}
            detail={() => jump('详情')}
            wore={wear}
            lock={toggle}
          />
          {page === '今日' && !!data.closet.length && !closetLooks.length && (
            <Link text="衣柜还凑不齐一套，去补齐  ›" on={() => go('衣柜')} />
          )}
          {page === '结果' && <Link text="调整筛选条件  ›" on={() => go('搭配')} />}
        </>
      )
    if (page === '搭配')
      return (
        <Filters
          q={prefs}
          set={(q) => {
            warn('')
            changePrefs(q)
          }}
          refImage={() => open('灵感')}
          pins={validPins}
          unlock={toggle}
          submit={submit}
          pickOwn={() => go('衣柜')}
          notify={warning}
        />
      )
    if (page === '详情')
      return (
        <>
          <Title
            text="搭配清单"
            back={pop}
            extra={<Link text={saved ? '取消收藏' : '收藏'} on={save} />}
          />
          <Text style={ui.sub}>点击单品查看详情或比价。换件只影响选中的位置。</Text>
          {look.map((x) => (
            <ItemLine
              g={x}
              key={x.id}
              on={() => toItem(x)}
              extra={
                <View style={ui.row}>
                  <Hit label={'锁定或解锁' + x.name} on={() => toggle(x)} style={ui.icon}>
                    {unlocked(x.slot) ? (
                      <LockKeyholeOpen color={subtle} size={17} />
                    ) : (
                      <LockKeyhole color={green} size={17} />
                    )}
                  </Hit>
                  {unlocked(x.slot) && <Link text="换件" on={() => open('换件', x)} />}
                </View>
              }
            />
          ))}
          <View style={ui.line} />
          <View style={ui.between}>
            <Text style={ui.t}>预计新增花费</Text>
            <Text style={ui.h}>{yuan(total(look))}</Text>
          </View>
          <Text style={ui.sub}>已拥有的单品不计价，其他价格来自本地样例。</Text>
          <Btn on={() => jump('试穿')}>试穿这套</Btn>
          <Btn alt on={wear}>
            {worn ? '今天已记录' : '今天穿了'}
          </Btn>
        </>
      )
    if (page === '换件' && g) {
      const options = all.filter(
        (x) => x.slot === g.slot && x.id !== g.id && compatible(x, applied),
      )
      return (
        <>
          <Title text={'替换' + g.slot} back={pop} />
          {options.length ? (
            options.map((x) => (
              <ItemLine
                key={x.id}
                g={x}
                on={() => swap(x)}
                extra={<Link text="选用" on={() => swap(x)} />}
              />
            ))
          ) : (
            <Text style={ui.sub}>暂无其他可用单品，请添加衣物或调整搭配条件。</Text>
          )}
        </>
      )
    }
    if (page === '脸模')
      return (
        <>
          <Title text={Platform.OS === 'web' ? '照片建脸' : '脸型与发型'} back={pop} extra={<Link text="完成" on={pop} />} />
          <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 35 : 12 }}>
            <View style={wide ? { flex: 1.12 } : null}>
              <Viewer inspect {...{ model, setModel, data, wide }} look={fitted} active="上衣" />
            </View>
            <View style={[wide && ui.flex, { gap: 12 }]}>
              <PortraitSettings model={model} />
              <Text style={ui.sub}>
                拖动查看侧脸和后脑。白模隐藏头发，方便检查脸型。发型使用三维预设，侧脸深度为估计值。
              </Text>
            </View>
          </View>
        </>
      )
    if (page === '试穿') {
      const isSaved = data.saved.some((s) => keyOf(resolve(s)) === keyOf(fitted))
      return (
        <FittingRoom
          camera={camera}
          model={model}
          setModel={setModel}
          data={data}
          look={fitted}
          back={pop}
          notify={toast}
          change={(items) => setFitIds(items.map((t) => t.id))}
          upload={() => open('添加')}
          settings={() => open('模特')}
          portrait={() => open('脸模')}
          saved={isSaved}
          save={() => {
            write({
              saved: isSaved
                ? data.saved.filter((s) => keyOf(resolve(s)) !== keyOf(fitted))
                : [fitted.map((t) => t.id), ...data.saved],
            })
            toast(isSaved ? '已取消收藏' : '已收藏到「我的」')
          }}
        />
      )
    }
    if (page === '单品' && g)
      return (
        <Pricing
          key={g.id}
          g={g}
          back={pop}
          open={toItem}
          tryItem={() => tryItem(g)}
          replace={swap}
          canSwap={
            stack.some((f) => ['结果', '详情', '今日'].includes(f.page)) &&
            look.some((t) => t.slot === g.slot && t.id !== g.id)
          }
          lock={() => toggle(g, true)}
          locked={!unlocked(g.slot) && validPins.some((t) => t.id === g.id)}
          edit={() => open('编辑', g)}
          remove={() => open('删除', g)}
          notify={toast}
          add={() => {
            if (data.closet.some((x) => x.asset === g.asset && x.name === g.name))
              return toast('同款已经在衣柜中')
            write({
              closet: [
                { ...g, id: 'w' + Date.now(), owned: true, source: '手动确认' },
                ...data.closet,
              ],
            })
            toast('已加入我的衣柜')
          }}
          laundry={() => {
            write({
              closet: data.closet.map((t) => (t.id === g.id ? { ...t, laundry: !t.laundry } : t)),
            })
            pin(validPins.filter((t) => t.id !== g.id))
            go('衣柜')
          }}
        />
      )
    if (['添加', '编辑', '灵感'].includes(page))
      return (
        <Import
          initial={g}
          back={pop}
          closet={data.closet}
          stylePhoto={page === '灵感'}
          notify={toast}
          match={(color, style) => {
            changePrefs({ ...prefs, style, preferColors: color ? [color] : [] })
            go('搭配')
          }}
          save={(item, more, fit) => {
            write({ closet: [item, ...data.closet.filter((x) => x.id !== item.id)] })
            if (fit) {
              tryItem(item)
              return
            }
            toast('已保存到本机衣柜')
            if (!more) go('衣柜')
          }}
        />
      )
    if (page === '衣柜')
      return (
        <>
          <Title
            text={'我的衣柜 · ' + data.closet.length}
            extra={
              <Hit
                label="添加衣物"
                style={[ui.icon, { backgroundColor: green }]}
                on={() => open('添加')}
              >
                <Plus size={23} color="white" />
              </Hit>
            }
          />
          {!data.closet.length ? (
            <>
              <View style={[ui.row, { gap: 8 }]}>
                {marketLook(0).map((x) => (
                  <ItemImage g={x} key={x.id} style={{ flex: 1, aspectRatio: 0.79 }} />
                ))}
              </View>
              <Text style={ui.h}>把常穿的单品放进来</Text>
              <Text style={ui.sub}>
                试试一件上衣、一条裤子和一双鞋，组成你的第一套每日穿搭。也可以先用体验衣柜试用。
              </Text>
              <Btn on={() => open('添加')}>添加第一件</Btn>
              <Btn
                alt
                on={() => {
                  write({ closet: demo() })
                  todayIndex(0)
                }}
              >
                导入体验衣柜
              </Btn>
            </>
          ) : (
            <>
              <Field
                label="查找单品"
                value={query}
                on={search}
                placeholder="名称、颜色、面料或风格"
              />
              <Choice options={['全部', ...categories]} value={cat} on={filter} />
              <View style={[ui.wrap, { alignItems: 'flex-start', gap: 12 }]}>
                {list.map((x) => (
                  <Hit
                    key={x.id}
                    label={x.name}
                    on={() => toItem(x)}
                    style={{ width: wide ? '23%' : '47%', gap: 7 }}
                  >
                    <ItemImage
                      g={x}
                      style={{
                        width: '100%',
                        aspectRatio: 0.92,
                        borderRadius: 20,
                        backgroundColor: x.laundry ? '#f4f0ea' : '#edf1e8',
                      }}
                    />
                    <Text style={ui.t} numberOfLines={1}>
                      {x.name}
                    </Text>
                    <Text style={[ui.sub, x.laundry && { color: red }]}>
                      {x.laundry ? '在洗 · 不参与推荐' : x.color + ' · ' + x.fabric}
                    </Text>
                  </Hit>
                ))}
              </View>
              {!list.length && <Text style={ui.sub}>没有匹配的单品。</Text>}
              <Btn
                on={() => {
                  changePrefs({
                    ...ownedCriteria,
                    dress:
                      data.closet.some((x) => x.slot === '连衣裙') &&
                      !data.closet.some((x) => x.slot === '上衣')
                        ? '连衣裙'
                        : '上下装',
                  })
                  pin([])
                  go('搭配')
                }}
              >
                用我的衣服搭一套
              </Btn>
            </>
          )}
        </>
      )
    if (page === '我的')
      return (
        <>
          <Title text="我的" />
          <Hit
            label="我的 3D 模特"
            on={() => open('试穿')}
            style={[ui.block, { backgroundColor: '#e4eddd', padding: 25, gap: 16 }]}
          >
            <View style={ui.between}>
              <Box color={green} size={34} strokeWidth={1.4} />
              <Daisy size={32} light />
            </View>
            <View style={ui.between}>
              <Text style={[ui.h, { color: ink, fontSize: 23 }]}>我的 3D 模特</Text>
              <ArrowRight color={green} />
            </View>
            <Text style={{ color: green, lineHeight: 21 }}>
              切换男女模特或白模，拍照换装，旋转查看全身。
            </Text>
          </Hit>
          {(['档案', '收藏', '记录'] as const).map((p, i) => (
            <Hit
              key={p}
              label={p}
              on={() => {
                setDraft(data.profile)
                open(p)
              }}
              style={[ui.between, ui.block]}
            >
              <Text style={ui.t}>{['尺寸与偏好', '收藏搭配', '穿搭记录'][i]}</Text>
              <View style={ui.row}>
                <Text style={ui.sub}>
                  {i === 0 ? '' : i === 1 ? data.saved.length : data.events.length}
                </Text>
                <ChevronRight size={18} color={subtle} />
              </View>
            </Hit>
          ))}
          <Text style={ui.sub}>
            本机体验版 · 资料保存在当前浏览器或应用内，未接入云端账号。样例穿搭图由 AI
            生成，商品和渠道均为演示数据。
          </Text>
          <Link text="清空本机资料" style={{ color: red }} on={() => open('清空')} />
        </>
      )
    if (page === '模特')
      return (
        <Avatar
          person={model}
          setPerson={setModel}
          look={fitted}
          camera={camera}
          save={(profile) => {
            write({ profile })
            pop()
            toast('已应用 · ' + measureSummary(profile, model, data.scans))
          }}
          data={data}
          update={(scans) => write({ scans })}
          back={pop}
          notify={toast}
        />
      )
    if (page === '档案')
      return (
        <>
          <Title text="尺寸与偏好" back={pop} />
          <BodyForm
            model={model}
            draft={draft}
            change={setDraft}
            save={(profile) => {
              write({ profile })
              changePrefs({
                ...prefs,
                style: profile.风格 || '极简',
                avoid: profile.排除 || '',
                temp: profile.体感 || '舒适',
              })
              pop()
              toast('已应用 · ' + measureSummary(profile, model, data.scans))
            }}
          >
            <Text style={ui.h}>常用风格</Text>
            <Choice
              options={['极简', '休闲', '复古', '清新', '通勤']}
              value={draft.风格 || '极简'}
              on={(v) => setDraft({ ...draft, 风格: v })}
            />
            <Choice
              options={['偏冷', '舒适', '炎热']}
              value={draft.体感 || '舒适'}
              on={(v) => setDraft({ ...draft, 体感: v })}
            />
            <Field
              label="日搭排除面料"
              value={draft.排除 || ''}
              on={(v) => setDraft({ ...draft, 排除: v })}
            />
          </BodyForm>
        </>
      )
    if (page === '收藏' || page === '记录') {
      const list = page === '收藏' ? data.saved.map((ids) => ({ ids, day: '已收藏' })) : data.events
      return (
        <>
          <Title text={page === '收藏' ? '收藏搭配' : '穿搭记录'} back={pop} />
          {!list.length && <Text style={ui.sub}>还没有内容，先去今日穿搭看看。</Text>}
          {list.map((row, i) => (
            <Hit
              key={i}
              label={row.day + '搭配'}
              style={ui.block}
              on={() => {
                const items = resolve(row.ids)
                choose(items)
                apply({
                  ...defaults,
                  budget: '',
                  mode: items.some((x) => x.owned) ? '混合搭配' : '全新购搭',
                })
                open('详情')
              }}
            >
              <Text style={ui.sub}>{row.day}</Text>
              <View style={ui.row}>
                {resolve(row.ids).map((x) => (
                  <ItemImage key={x.id} g={x} style={{ flex: 1, height: 92, padding: 4 }} />
                ))}
              </View>
            </Hit>
          ))}
        </>
      )
    }
    if (page === '删除' || page === '清空')
      return (
        <>
          <Title text={g ? '删除这件单品？' : '清空全部本机资料？'} back={pop} />
          <Text style={ui.t}>
            {g
              ? '将一并删除包含该单品的穿搭记录和收藏。'
              : '本机衣柜、照片、尺寸、轮廓、收藏、穿搭记录和试穿缓存将一并删除。'}
            此操作无法撤销。
          </Text>
          <Btn
            danger
            on={() => {
              if (g) remove(g)
              else {
                setFaces({})
                void clearStudioCache().catch(() => toast('资料已清除，未能确认本机 AI 缓存已清除'))
                write(empty())
                pin([])
                changePrefs(defaults)
                setDraft({})
                apply(defaults)
                choose(marketLook(0))
                setModel('女模')
                setFitIds([])
                setFeed([])
                todayIndex(0)
                go('今日')
              }
            }}
          >
            确认删除
          </Btn>
          <Btn alt on={pop}>
            取消
          </Btn>
        </>
      )
  }
  function tabBar() {
    return (
      <View style={[ui.between, { gap: wide ? 9 : 3, paddingHorizontal: wide ? 0 : 18 }]}>
        {tabs.map((t, i) => {
          const Icon = icons[i],
            selected = active === t
          return (
            <React.Fragment key={t}>
              {i === 2 && !wide && (
                <Hit
                  label="拍照入柜"
                  style={[ui.icon, { backgroundColor: green, width: 46, height: 46 }]}
                  on={() => open('添加')}
                >
                  <Plus size={26} color="white" />
                </Hit>
              )}
              <Hit
                label={t}
                selected={selected}
                on={() => go(t)}
                style={{
                  flexDirection: wide ? 'row' : 'column',
                  gap: wide ? 6 : 3,
                  alignItems: 'center',
                  paddingVertical: 8,
                  paddingHorizontal: wide ? 18 : 0,
                  borderRadius: 25,
                  backgroundColor: wide && selected ? '#e8efdf' : 'transparent',
                  minWidth: 52,
                }}
              >
                {!wide && (
                  <Icon size={22} color={hitColor(selected)} strokeWidth={selected ? 2.25 : 1.7} />
                )}
                <Text
                  style={{
                    color: hitColor(selected),
                    letterSpacing: wide ? 1.5 : 0.2,
                    fontSize: wide ? 16 : 12,
                    fontWeight: selected ? '700' : '400',
                  }}
                >
                  {t}
                </Text>
              </Hit>
            </React.Fragment>
          )
        })}
      </View>
    )
  }
  if (!ready)
    return (
      <SafeAreaView style={{ flex: 1, justifyContent: 'center' }}>
        {error ? <Text>{error}</Text> : <ActivityIndicator color={green} />}
      </SafeAreaView>
    )
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: paper }}>
      <StatusBar barStyle="dark-content" />
      {(wide || page === '今日') && (
        <View
          style={[
            ui.between,
            {
              alignSelf: 'center',
              width: '100%',
              maxWidth: 1110,
              paddingHorizontal: wide ? 38 : 20,
              paddingVertical: wide ? 21 : 8,
            },
          ]}
        >
          <Hit label="搭衣首页" on={() => go('今日')} style={ui.row}>
            <Wordmark />
          </Hit>
          {wide && tabBar()}
          <View style={ui.row}>
            <Hit label="查看收藏" style={ui.icon} on={() => open('收藏')}>
              <Heart size={22} color={ink} />
            </Hit>
            {wide && (
              <Btn
                on={() => open('添加')}
                style={{ minHeight: 42 }}
                icon={<Plus size={18} color="white" />}
              >
                添加衣物
              </Btn>
            )}
          </View>
        </View>
      )}
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: wide ? 38 : 20,
          paddingTop: wide ? 18 : 5,
          paddingBottom: 35,
          width: '100%',
          maxWidth:
            wide && (home || page === '衣柜' || page === '试穿' || page === '模特' || page === '脸模')
              ? 1110
              : 660,
          alignSelf: 'center',
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={ui.stack}>
          {!!error && <Text style={{ color: red }}>{error}</Text>}
          <FaceContext.Provider value={session}>{pageContent()}</FaceContext.Provider>
        </View>
      </ScrollView>
      {!fittingFrame && (stack.length === 1 || page === '结果' || page === '详情') && (
        <StudioReturn resume={() => open('试穿')} dismiss={dismissStudio} />
      )}
      {!wide && stack.length === 1 && (
        <View
          style={{
            backgroundColor: '#fffffc',
            borderTopWidth: 0.6,
            borderTopColor: '#edf0e7',
            paddingVertical: 4,
          }}
        >
          {tabBar()}
        </View>
      )}
      {!!msg && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: 96,
            alignSelf: 'center',
            backgroundColor: ink,
            borderRadius: 18,
            paddingVertical: 13,
            paddingHorizontal: 19,
            maxWidth: '88%',
          }}
        >
          <Text accessibilityLiveRegion="polite" style={{ color: 'white', lineHeight: 21 }}>
            {msg}
          </Text>
        </View>
      )}
    </SafeAreaView>
  )
}
