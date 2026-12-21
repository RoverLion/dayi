import React from 'react'
import { View, Text, Image } from 'react-native'
import {
  CalendarCheck,
  ChevronRight,
  Heart,
  RefreshCw,
  ScanLine,
  Check,
  ArrowUpRight,
  LockKeyhole,
  LockKeyholeOpen,
} from 'lucide-react-native'
import { Leaves } from './Brand'
import { colors } from './vision'
import { art, covers } from './media'
import { Btn, Hit, ItemImage, ui, ink, green, subtle, paper } from './ui'
import { edits, editorial, total, yuan, type Garment } from './engine'
export type LookProps = {
  look: Garment[]
  next: () => void
  canNext: boolean
  saved: boolean
  save: () => void
  open: (g: Garment) => void
  tryOn: () => void
  wore: () => void
  worn: boolean
  detail: () => void
  wide: boolean
  source: string
  lock: (g: Garment) => void
  locked: Garment[]
}
export function Story({
  look,
  next,
  canNext,
  saved,
  save,
  open,
  tryOn,
  wore,
  worn,
  detail,
  wide,
  source,
  lock,
  locked,
}: LookProps) {
  const i = editorial(look)
  const story = edits[i],
    sum = total(look)
  const isOwned = look.every((x) => x.owned)
  const title = story?.title || (isOwned ? '衣柜新搭' : look[0].style.split(' ')[0] + '日常')
  const palette = [...new Set(look.map((x) => x.color))]
  const tags = [...new Set([story?.mood || look[0].style.split(' ')[0], source])]
  const artList = look.map((g, j) => {
    const big = !story
    const angle = {
      上衣: '-7deg',
      下装: '7deg',
      连衣裙: '-6deg',
      外套: '6deg',
      鞋履: '-8deg',
      包袋: '7deg',
    }[g.slot]
    const tall = ['下装', '连衣裙', '外套'].includes(g.slot)
    return (
      <Hit
        key={g.id}
        label={g.name + '平铺'}
        on={() => open(g)}
        style={{
          flex: big ? undefined : tall ? 1.25 : g.slot === '鞋履' ? 0.72 : 1,
          width: big ? (look.length > 4 ? '31%' : '45%') : '100%',
          height: big ? '44%' : undefined,
          minHeight: 0,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Image
          source={art(g)}
          resizeMode="contain"
          style={{ width: '91%', height: '88%', transform: [{ rotate: angle }] }}
        />
      </Hit>
    )
  })
  const board = (
    <View
      style={{
        flexDirection: 'row',
        width: wide ? '55%' : '100%',
        aspectRatio: story ? 1.04 : 1.15,
        overflow: 'hidden',
        borderRadius: wide ? 32 : 25,
        backgroundColor: '#edf1e7',
      }}
    >
      {story && (
        <Hit
          label="查看搭配详情"
          on={detail}
          style={{ width: '63.5%', height: '100%', backgroundColor: '#f3f1e9' }}
        >
          <Image source={covers[i]} style={{ height: '100%', width: '100%' }} resizeMode="cover" />
        </Hit>
      )}
      <View
        style={{
          flex: 1,
          paddingHorizontal: wide ? 20 : 10,
          paddingVertical: wide ? 17 : 10,
          flexDirection: story ? 'column' : 'row',
          flexWrap: story ? 'nowrap' : 'wrap',
          justifyContent: 'space-around',
          alignItems: 'center',
        }}
      >
        {artList}
      </View>
      {!story && (
        <Hit
          label="查看搭配详情"
          on={detail}
          style={[
            ui.icon,
            { position: 'absolute', bottom: 10, right: 10, backgroundColor: '#fffefa' },
          ]}
        >
          <ArrowUpRight size={20} color={green} />
        </Hit>
      )}
      <Hit
        label={saved ? '取消收藏' : '收藏搭配'}
        on={save}
        style={[
          ui.icon,
          {
            position: 'absolute',
            left: 14,
            top: 14,
            backgroundColor: '#fffef7ec',
            width: 38,
            height: 38,
          },
        ]}
      >
        <Heart
          size={20}
          strokeWidth={1.8}
          color={saved ? '#ba7364' : ink}
          fill={saved ? '#ba7364' : 'transparent'}
        />
      </Hit>
    </View>
  )
  const copy = (
    <View style={{ gap: wide ? 14 : 9 }}>
      <View style={ui.between}>
        <View style={[ui.row, { gap: 7, flexShrink: 1 }]}>
          <Text
            style={{ color: ink, fontSize: wide ? 29 : 22, fontWeight: '600', letterSpacing: 1.2 }}
          >
            {title}
          </Text>
          <Leaves />
        </View>
        <View style={[ui.row, { gap: 0 }]}>
          {palette.map((c, j) => (
            <View
              key={c}
              style={{
                height: 22,
                width: 22,
                borderRadius: 16,
                marginLeft: j ? -5 : 0,
                borderWidth: 2,
                borderColor: paper,
                backgroundColor: 'rgb(' + (colors[c] || [199, 206, 189]).join(',') + ')',
              }}
            />
          ))}
        </View>
      </View>
      <Text
        style={[ui.t, { fontSize: wide ? 15 : 14, lineHeight: wide ? 25 : 22, color: '#657164' }]}
      >
        {story?.desc ||
          palette.slice(0, 3).join('、') +
            '搭配。' +
            (isOwned ? '今天这套，衣柜里就有。' : '选择单品查看相似款或锁定搭配。')}
      </Text>
    </View>
  )
  const actions = (
    <View style={[ui.row, { gap: 12 }]}>
      <Btn
        alt
        style={[ui.flex, { paddingHorizontal: 8 }]}
        icon={<RefreshCw size={17} color={green} strokeWidth={1.8} />}
        disabled={!canNext}
        on={next}
      >
        换一套
      </Btn>
      <Btn
        style={{ flex: 1.4, paddingHorizontal: 8 }}
        icon={<ScanLine size={19} color="white" strokeWidth={1.8} />}
        on={tryOn}
      >
        试穿这套
      </Btn>
    </View>
  )
  const items = (
    <View style={{ gap: 3 }}>
      <View style={ui.between}>
        <Text style={[ui.h, { fontSize: 16 }]}>
          搭配清单 <Text style={[ui.serif, { color: subtle, fontSize: 15 }]}> · {look.length}</Text>
        </Text>
        <Hit label="清单与比价" on={detail} style={[ui.row, { gap: 3, minHeight: 36 }]}>
          <Text style={{ color: green, fontSize: 14, fontWeight: '600' }}>
            {sum ? '预计新增 ' + yuan(sum) : '全部已有'}
          </Text>
          <ChevronRight color={green} size={15} />
        </Hit>
      </View>
      {look.map((g, j) => {
        const fixed = locked.some((x) => x.id === g.id)
        return (
          <View
            key={g.id}
            style={[
              ui.row,
              {
                paddingVertical: 8,
                borderBottomWidth: j === look.length - 1 ? 0 : 1,
                borderColor: '#ebeee6',
              },
            ]}
          >
            <Hit label={g.name} on={() => open(g)} style={[ui.row, ui.flex, { gap: 12 }]}>
              <ItemImage
                g={g}
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 14,
                  padding: 5,
                  backgroundColor: ['#f2eee6', '#edf1ee', '#f3f1ea'][j % 3],
                }}
              />
              <View style={[ui.flex, { gap: 3 }]}>
                <Text numberOfLines={1} style={{ fontSize: 14, color: ink, fontWeight: '500' }}>
                  {g.name}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: 12, color: subtle }}>
                  {g.color} · {g.fabric}
                </Text>
              </View>
              <Text style={{ fontSize: 14, color: ink, fontWeight: '500' }}>
                {g.owned ? '已拥有' : yuan(g.price)}
              </Text>
            </Hit>
            <Hit
              label={'锁定或解锁' + g.name}
              on={() => lock(g)}
              style={{ width: 34, height: 40, alignItems: 'center', justifyContent: 'center' }}
            >
              {fixed ? (
                <LockKeyhole size={17} color={green} />
              ) : (
                <LockKeyholeOpen size={17} color="#8b998e" strokeWidth={1.6} />
              )}
            </Hit>
          </View>
        )
      })}
    </View>
  )
  return (
    <View
      style={{
        gap: wide ? 52 : 16,
        flexDirection: wide ? 'row' : 'column',
        alignItems: wide ? 'center' : 'stretch',
      }}
    >
      {board}
      <View style={[wide && ui.flex, { gap: wide ? 19 : 14, width: wide ? undefined : '100%' }]}>
        <View style={ui.between}>
          <View style={[ui.row, { gap: 7 }]}>
            {tags.map((t) => (
              <Text
                key={t}
                style={{
                  backgroundColor: '#e7efe1',
                  color: green,
                  fontSize: 12,
                  fontWeight: '500',
                  borderRadius: 12,
                  overflow: 'hidden',
                  paddingHorizontal: 11,
                  paddingVertical: 5,
                }}
              >
                {t}
              </Text>
            ))}
          </View>
          <Hit label="今天穿了" on={wore} style={[ui.row, { gap: 5, minHeight: 32 }]}>
            {worn ? <Check size={16} color={green} /> : <CalendarCheck size={16} color={green} />}
            <Text style={{ fontSize: 13, color: green, fontWeight: '500' }}>
              {worn ? '已记录' : '今天穿了'}
            </Text>
          </Hit>
        </View>
        {copy}
        {wide ? items : actions}
        {wide ? actions : items}
        <Text style={{ fontSize: 12, color: subtle }}>
          {isOwned ? '仅从可穿衣物中选取' : '示例商品与价格 · 仅供体验'}
        </Text>
      </View>
    </View>
  )
}
