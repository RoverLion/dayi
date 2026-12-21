import AsyncStorage from '@react-native-async-storage/async-storage'
import type { Garment, EventRow } from './engine'
import type { sections } from './vision'
export type Scans = { front?: ReturnType<typeof sections>; side?: ReturnType<typeof sections> }
export const measurements = ['身高', '肩宽', '胸围', '腰围', '臀围', '内侧腿长']
export type Profile = Record<string, string>
export type Data = {
  closet: Garment[]
  saved: string[][]
  events: EventRow[]
  profile: Profile
  scans: Scans
}
export const empty = (): Data => ({ closet: [], saved: [], events: [], profile: {}, scans: {} })
const key = 'dayi:local:1'
export async function restore(): Promise<Data> {
  const value = await AsyncStorage.getItem(key)
  if (!value) return empty()
  const data: Data = JSON.parse(value)
  await Promise.all(
    data.closet.map(async (g) => {
      if (g.photo?.startsWith('dayi:photo:')) {
        g.photo = (await AsyncStorage.getItem(g.photo)) || undefined
      }
    }),
  )
  return data
}
let queue = Promise.resolve()
export function persist(data: Data) {
  // 照片单独存放，避免相册增长使整条档案超过设备单条记录上限。
  const p = queue.then(async () => {
    const active = new Set<string>()
    const records = data.closet.map((g) => {
      if (!g.photo) return g
      const photo = 'dayi:photo:' + g.id
      active.add(photo)
      return { ...g, photo }
    })
    for (const g of data.closet) {
      if (!g.photo) continue
      const id = 'dayi:photo:' + g.id
      if ((await AsyncStorage.getItem(id)) !== g.photo) await AsyncStorage.setItem(id, g.photo)
    }
    await AsyncStorage.setItem(key, JSON.stringify({ ...data, closet: records }))
    const stale = (await AsyncStorage.getAllKeys()).filter(
      (k) => k.startsWith('dayi:photo:') && !active.has(k),
    )
    if (stale.length) await AsyncStorage.multiRemove(stale)
  })
  queue = p.catch(() => {})
  return p
}
