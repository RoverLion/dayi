import type { Figure } from './tailor'
import type { Garment } from './engine'
import type { Model } from './human'

export type Picture = { id: string; url: string; title: string; seconds: number; cached?: boolean }

// 原图由衣柜持有。照片换成新单品对象时换版本，键中不存照片、原始档案或人像采样。
let nextVersion = 0
const photos = new WeakMap<Garment, number>()
function piece(g: Garment) {
  if (g.photo && !photos.has(g)) photos.set(g, ++nextVersion)
  return [
    g.slot,
    g.id,
    g.photo ? photos.get(g) : g.asset,
    g.name,
    g.color,
    g.fabric,
    g.pattern,
    g.cut,
    g.size,
  ]
}

export function sceneKey(model: Model, figure: Figure, look: Garment[]) {
  // 同一套衣服按部位排序。换装顺序和收藏、浏览记录均不影响画面。
  const items = [...look].sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0))
  const { height, sh, ch, cd, wa, wd, hip, hd, crotch } = figure
  return JSON.stringify([model, height, sh, ch, cd, wa, wd, hip, hd, crotch, items.map(piece)])
}

// 保留跨试衣页的成图，按最近使用顺序淘汰。读取不续期，失败时保留旧图。
const images = new Map<string, { picture: Picture; expires: number }>()
export const studioPhotoLifetime = 60 * 60 * 1000
const limit = 24

export function cachedPhoto(key: string) {
  const item = images.get(key)
  if (!item) return
  images.delete(key)
  if (item.expires <= Date.now()) return
  images.set(key, item)
  return { ...item.picture, cached: true }
}

export function keepPhoto(key: string, picture: Picture) {
  images.delete(key)
  images.set(key, { picture, expires: Date.now() + studioPhotoLifetime })
  if (images.size > limit) images.delete(images.keys().next().value!)
}

export function discardPhoto(key: string) {
  images.delete(key)
}

export function clearStudioPhotos() {
  images.clear()
}
