import { packWeaves } from './textile'
import { decode } from 'fast-png'
import { localBytes } from './media'
import { studioHuman } from './studioForm'
import { isMale, isClay, type Model, type PackedPart } from './human'
import type { Raster } from './vision'
import type { Figure } from './tailor'

const atlas = [
  require('../assets/figure/iris.png'),
  require('../assets/figure/brow.png'),
  require('../assets/figure/lash.png'),
]
const images = new Map<number, Promise<Raster>>()
async function texture(asset: number) {
  const cached = images.get(asset)
  if (cached) return cached
  const task = localBytes(asset).then((bytes) => {
    const { width, height, data, channels, depth } = decode(bytes)
    if ((channels !== 4 && channels !== 3) || depth !== 8) throw Error('材质格式无效')
    if (channels === 4)
      return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
    const pixels = new Uint8Array(width * height * 4)
    for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
      pixels[j] = data[i]
      pixels[j + 1] = data[i + 1]
      pixels[j + 2] = data[i + 2]
      pixels[j + 3] = 255
    }
    return { width, height, data: pixels }
  })
  images.set(asset, task)
  try {
    return await task
  } catch (e) {
    images.delete(asset)
    throw e
  }
}
let weaves: Promise<Raster> | undefined
export function loadWeaves() {
  return (weaves ??= texture(require('../assets/figure/weaves.png'))
    .then(packWeaves)
    .catch((reason) => {
      weaves = undefined
      throw reason
    }))
}

export async function loadHuman(f: Figure, mode: Model) {
  const male = isMale(mode)
  const [body]: PackedPart[] = male
    ? require('../assets/figure/storeMale.json')
    : require('../assets/figure/storeFemale.json')
  if (isClay(mode)) return studioHuman(body, [], [], f, mode)
  const shape: PackedPart[] = male
    ? require('../assets/figure/male.json')
    : require('../assets/figure/female.json')
  const maps = [
    require('../assets/figure/portrait.png'),
    ...atlas,
    male ? require('../assets/figure/maleHair.png') : require('../assets/figure/femaleHair.png'),
  ]
  return studioHuman(body, shape, await Promise.all(maps.map(texture)), f, mode)
}
