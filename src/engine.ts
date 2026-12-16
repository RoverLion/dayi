import type { Pattern } from './fitting'
export const categories = ['上衣', '下装', '鞋履', '包袋', '外套', '连衣裙'] as const
export type Slot = (typeof categories)[number]
export const styles = ['极简', '休闲', '复古', '清新', '通勤']
export const modes = ['全新购搭', '我的衣柜', '混合搭配'] as const
export type Mode = (typeof modes)[number]
export type Garment = {
  id: string
  slot: Slot
  name: string
  color: string
  fabric: string
  style: string
  cut: '女装' | '男装' | '通用'
  price: number
  asset?: number
  photo?: string
  pattern?: Pattern
  owned?: boolean
  laundry?: boolean
  source?: string
  size?: string
}
type Row = [Slot, string, string, string, string, number, Garment['cut']?]
const inventory: Row[] = [
  ['上衣', '麻花针织开衫', '米白', '纯棉', '极简 通勤', 189, '女装'],
  ['上衣', '牛津纺衬衫', '浅蓝', '纯棉', '休闲 通勤', 159],
  ['上衣', '圆领羊毛衫', '酒红', '羊毛', '复古 通勤', 229],
  ['上衣', '海魂条纹短袖', '藏青', '纯棉', '休闲 清新', 99],
  ['下装', '直筒西裤', '深灰', '聚酯纤维', '极简 通勤', 169],
  ['下装', '水洗牛仔裤', '浅蓝', '棉混纺', '休闲 清新', 179],
  ['下装', '百褶半裙', '咖啡', '聚酯纤维', '复古 通勤', 159, '女装'],
  ['下装', '宽松休闲裤', '卡其', '棉麻', '清新 休闲', 149],
  ['鞋履', '皮面乐福鞋', '黑', '牛皮', '极简 通勤 复古', 219],
  ['鞋履', '复古慢跑鞋', '白', '网布', '休闲 清新', 199],
  ['包袋', '小号手提包', '酒红', '牛皮', '复古 通勤', 139],
  ['包袋', '通勤托特包', '棕', '牛皮', '极简 休闲 清新', 179],
  ['外套', '双排扣风衣', '卡其', '棉混纺', '休闲 清新 复古', 279],
  ['外套', '羊毛混纺西装', '藏青', '羊毛混纺', '极简 通勤', 299],
  ['连衣裙', '收腰黑裙', '黑', '棉混纺', '极简 通勤 复古', 239, '女装'],
  ['连衣裙', '泡泡袖长裙', '鼠尾草绿', '棉麻', '清新 休闲', 199, '女装'],
  ['上衣', '混纺短开衫', '米白', '棉涤混纺', '极简 休闲', 129, '女装'],
]
export const goods: Garment[] = inventory.map(
  ([slot, name, color, fabric, style, price, cut = '通用'], i) => ({
    id: 'p' + i,
    slot,
    name,
    color,
    fabric,
    style,
    price: price * 100,
    cut,
    asset: i === 16 ? 0 : i,
    source: '样例商品',
  }),
)
export const edits = [
  {
    ids: [0, 4, 8],
    title: '暖调通勤',
    mood: '极简',
    desc: '柔软的米白针织，配上利落的深灰直筒裤。',
  },
  {
    ids: [1, 5, 9],
    title: '蓝调漫步',
    mood: '休闲',
    desc: '浅蓝衬衫配水洗牛仔，用一双白鞋提亮。',
  },
  {
    ids: [2, 6, 8],
    title: '复古午后',
    mood: '复古',
    desc: '酒红毛衫与深咖百褶裙，配一双黑色皮鞋。',
  },
  {
    ids: [15, 9],
    title: '一抹鼠尾草',
    mood: '清新',
    desc: '草绿色长裙搭配白色跑鞋，把轻松的周末穿在身上。',
  },
  {
    ids: [3, 7, 9],
    title: '海岸假日',
    mood: '休闲',
    desc: '细条纹和沙色长裤呼应海岸的色调，白鞋干净利落。',
  },
]
export const marketLook = (i: number) => edits[i].ids.map((n) => goods[n])
export const yuan = (cents: number) => '¥' + (cents / 100).toFixed(cents % 100 ? 2 : 0)
export const total = (items: Garment[]) => items.reduce((v, i) => v + (i.owned ? 0 : i.price), 0)
export const keyOf = (items: Garment[]) =>
  items
    .map((t) => t.id)
    .sort()
    .join('|')
export const editorial = (items: Garment[]) =>
  edits.findIndex((_, i) => keyOf(items) === keyOf(marketLook(i)))
export type Criteria = {
  mode: Mode
  style: string
  scene: string
  gender: string
  budget: string
  avoid: string
  dress: string
  coat: boolean
  bag: boolean
  temp: string
  preferColors: string[]
}
export const defaults: Criteria = {
  mode: '全新购搭',
  style: '极简',
  scene: '通勤',
  gender: '不限',
  budget: '600',
  avoid: '',
  dress: '上下装',
  coat: false,
  bag: false,
  temp: '舒适',
  preferColors: [],
}
export type EventRow = { key: string; day: string; kind: 'wore' | 'skip'; ids: string[] }
export function compatible(x: Garment, q: Criteria) {
  if (x.laundry || (q.gender !== '不限' && x.cut !== '通用' && x.cut !== q.gender)) return false
  const avoid = q.avoid
    .trim()
    .split(/[，,、\s]+/)
    .filter(Boolean)
  if (avoid.length && (!x.fabric || x.fabric === '未知' || avoid.some((a) => x.fabric.includes(a))))
    return false
  if ((q.mode === '我的衣柜' && !x.owned) || (q.mode === '全新购搭' && x.owned)) return false
  return true
}
export function combine(q: Criteria, closet: Garment[], pins: Garment[] = [], history: EventRow[] = []) {
  const failed = (msg: string) => ({ looks: [] as Garment[][], msg })
  const cap =
    q.mode === '我的衣柜' || q.budget.trim() === '' ? Infinity : Math.round(Number(q.budget) * 100)
  if (Number.isNaN(cap) || cap < 0) return failed('请输入有效的预算金额')
  const pinned = new Set(pins.map((x) => x.slot))
  if (
    pinned.size !== pins.length ||
    (pinned.has('连衣裙') && (pinned.has('上衣') || pinned.has('下装')))
  )
    return failed('连衣裙和上下装不能同时锁定，请先解锁')
  const pool = [...closet, ...goods].filter((x) => compatible(x, q))
  if (pins.some((x) => !pool.some((y) => y.id === x.id)))
    return failed('锁定的衣物与当前筛选条件冲突，请调整条件或解锁')
  const dress = pinned.has('连衣裙') || q.dress === '连衣裙'
  if (dress && (pinned.has('上衣') || pinned.has('下装'))) return failed('请先解锁上衣或下装')
  const slots: Slot[] = dress ? ['连衣裙'] : ['上衣', '下装']
  if (q.coat || pinned.has('外套')) slots.push('外套')
  slots.push('鞋履')
  if (q.bag || pinned.has('包袋')) slots.push('包袋')
  const sceneTag =
    ({ 周末: '休闲', 约会: '复古', 出游: '清新' } as Record<string, string>)[q.scene] || q.scene
  const score = (x: Garment) => {
    let s =
      (x.style.includes(q.style) ? 30 : 0) + (x.style.includes(sceneTag) ? 15 : 0) + (x.owned ? 32 : 0)
    if (q.preferColors.includes(x.color)) s += 20
    if (q.temp === '偏冷' && /羊毛|针织|风衣/.test(x.fabric + x.name)) s += 17
    if (q.temp === '炎热' && /短袖|棉麻|裙/.test(x.name + x.fabric)) s += 15
    if (q.temp === '炎热' && /羊毛|针织/.test(x.fabric + x.name)) s -= 40
    history.slice(0, 4).forEach((e, k) => {
      if (e.ids.includes(x.id)) s -= (e.kind === 'skip' ? 5 : 3) * (4 - k)
    })
    return s
  }
  const choices = slots.map((slot) => {
    const pin = pins.find((x) => x.slot === slot)
    return pool
      .filter((x) => x.slot === slot && (!pin || pin.id === x.id))
      .sort((a, b) => score(b) - score(a))
  })
  const miss = slots.filter((_, i) => !choices[i].length)
  if (miss.length) return failed('缺少可用的' + miss.join('、') + '，请调整条件或补齐单品')
  const min = choices.reduce((v, p) => v + Math.min(...p.map((x) => (x.owned ? 0 : x.price))), 0)
  if (min > cap)
    return failed('整套最低 ' + yuan(min) + '，还差 ' + yuan(min - cap) + '。可提高预算或减少选配件')
  let list: { items: Garment[]; s: number }[] = [{ items: [], s: 0 }]
  choices.forEach((p, k) => {
    const reserve = choices
      .slice(k + 1)
      .reduce((v, a) => v + Math.min(...a.map((x) => (x.owned ? 0 : x.price))), 0)
    list = list
      .flatMap((row) => p.map((x) => ({ items: [...row.items, x], s: row.s + score(x) })))
      .filter((r) => total(r.items) + reserve <= cap)
      .sort((a, b) => b.s - a.s)
      .slice(0, 72)
  })
  list.forEach((r) => {
    const known = editorial(r.items)
    if (known >= 0 && edits[known].mood === q.style) r.s += 16
    if (history.slice(0, 5).some((e) => e.key === keyOf(r.items))) r.s -= 26
  })
  list.sort((a, b) => b.s - a.s)
  const top: Garment[][] = []
  while (list.length && top.length < 3) {
    const next = list.shift()!.items
    top.push(next)
    list.forEach((r) => {
      r.s -= r.items.filter((x) => next.includes(x) && !pinned.has(x.slot)).length * 9
    })
    list.sort((a, b) => b.s - a.s)
  }
  return { looks: top, msg: '' }
}
export function quoteRows(g: Garment, size: string) {
  const rows = [
    { shop: '样例店 A', size, base: g.price + 2000, discount: 2000, freight: 0 },
    { shop: '样例店 B', size, base: g.price - 1000, discount: 0, freight: 1500 },
    {
      shop: '样例店 C',
      size:
        g.slot === '包袋'
          ? '加大版'
          : g.slot === '鞋履'
            ? String(Number(size) + 1)
            : size === 'S'
              ? 'M'
              : 'S',
      base: g.price - 4000,
      discount: 0,
      freight: 0,
    },
    { shop: '样例店 D', size, base: g.price - 700, discount: 0, freight: null },
  ]
  return rows.map((r) => ({
    ...r,
    net: r.freight === null || r.size !== size ? null : r.base - r.discount + r.freight,
  }))
}
export function similar(x: Garment) {
  return goods
    .filter((g) => g.slot === x.slot && g.id !== x.id)
    .sort((a, b) => Number(b.color === x.color) - Number(a.color === x.color) || a.price - b.price)
}
export const sizes = (g: Garment) =>
  g.slot === '鞋履'
    ? ['36', '37', '38', '39', '40', '41', '42', '43']
    : g.slot === '包袋'
      ? ['均码']
      : ['XS', 'S', 'M', 'L', 'XL', 'XXL']
export const isoDay = () => {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}
