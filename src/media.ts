import { whiteBackgroundTee } from './tee'
import { Asset } from 'expo-asset'
import { File } from 'expo-file-system'
import { decode as decodePng } from 'fast-png'
import { recognizeCut, measureCloth, type Cloth } from './fitting'
import * as Picker from 'expo-image-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { Platform } from 'react-native'
import { decode } from 'jpeg-js'
import { encode } from 'fast-png'
import { toByteArray, fromByteArray } from 'base64-js'
import { segment, type Raster } from './vision'
import { matchSample } from './accessory'
import type { Garment } from './engine'
import features from './features.json'

export const covers = [
  require('../assets/spring.jpg'),
  require('../assets/editorial0.jpg'),
  require('../assets/editorial1.jpg'),
  require('../assets/editorial2.jpg'),
  require('../assets/editorial3.jpg'),
]
const assets = [
  require('../assets/c0.png'),
  require('../assets/c1.png'),
  require('../assets/c2.png'),
  require('../assets/c3.png'),
  require('../assets/c4.png'),
  require('../assets/c5.png'),
  require('../assets/c6.png'),
  require('../assets/c7.png'),
  require('../assets/c8.png'),
  require('../assets/c9.png'),
  require('../assets/c10.png'),
  require('../assets/c11.png'),
  require('../assets/c12.png'),
  require('../assets/c13.png'),
  require('../assets/c14.png'),
  require('../assets/c15.png'),
]
export function art(g: Garment) {
  return g.photo ? { uri: g.photo } : assets[g.asset ?? 0]
}
export function raster(base64: string) {
  return decode(toByteArray(base64), { useTArray: true, maxResolutionInMP: 2 })
}
// Web 选择器和 saveAsync 各自创建临时地址，图像对象的 release() 只释放中间帧。
export function releasePickedURL(uri?: string) {
  if (Platform.OS === 'web' && uri?.startsWith('blob:')) URL.revokeObjectURL(uri)
}
export async function pick(camera = false, limit = 640) {
  const settings: Picker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.92,
    allowsEditing: false,
  }
  if (camera && Platform.OS !== 'web' && !(await Picker.requestCameraPermissionsAsync()).granted)
    throw Error('需要相机权限，也可以从相册选择')
  const result = await (camera
    ? Picker.launchCameraAsync(settings)
    : Picker.launchImageLibraryAsync(settings))
  if (result.canceled) return
  const item = result.assets[0]
  let task: ReturnType<typeof ImageManipulator.manipulate> | undefined
  try {
    task = ImageManipulator.manipulate(item.uri)
    if (Math.max(item.width, item.height) > limit)
      task.resize(item.width > item.height ? { width: limit } : { height: limit })
    const img = await task.renderAsync()
    try {
      const data = await img.saveAsync({ format: SaveFormat.JPEG, base64: true, compress: 0.86 })
      releasePickedURL(data.uri)
      if (!data.base64) throw Error('无法读取图片')
      return { uri: 'data:image/jpeg;base64,' + data.base64, raw: raster(data.base64) }
    } finally {
      img.release()
    }
  } finally {
    releasePickedURL(item.uri)
    task?.release()
  }
}
export const png = (raw: Raster) =>
  'data:image/png;base64,' + fromByteArray(encode({ ...raw, channels: 4 }))
export function identify(img: Raster, threshold = 26) {
  let cut = segment(img, threshold)
  const { ref, color, uncertain } = matchSample(cut.img, cut.shape, features)
  // 白色鞋带与白底接近。标准模式保留更多浅色细节，但不接受包含大片背景的新轮廓。
  if (ref.slot === '鞋履' && color === '白' && threshold === 24) {
    const soft = segment(img, 12)
    if (soft.img.width <= cut.img.width * 1.05 && soft.img.height <= cut.img.height * 1.05)
      cut = soft
  }
  return {
    ref,
    color,
    pattern: recognizeCut(ref.slot, ref.name, cut.img),
    photo: png(cut.img),
    uncertain: cut.coverage > 0.78 || uncertain,
  }
}
export function splitImage(img: Raster, side: number) {
  const { width, height, data } = img
  const x = side === 2 ? Math.floor(width / 2) : 0,
    y = side === 4 ? Math.floor(height / 2) : 0
  const w = side === 1 || side === 2 ? Math.floor(width / 2) : width,
    h = side === 3 || side === 4 ? Math.floor(height / 2) : height
  const cut = new Uint8Array(w * h * 4)
  for (let i = 0; i < h; i++)
    cut.set(data.subarray(4 * ((y + i) * width + x), 4 * ((y + i) * width + x + w)), i * w * 4)
  return { width: w, height: h, data: cut }
}

// 只解码本机入柜照片和应用内单品图。只在内存缓存内置样例。
const fabrics = new Map<number, Cloth>()
export async function garmentSurface(g: Garment): Promise<Cloth> {
  let bytes: Uint8Array
  if (g.photo) {
    if (g.photo.startsWith('data:image/jpeg;base64,'))
      return measureCloth(segment(raster(g.photo.split(',')[1]), 24).img)
    if (!g.photo.startsWith('data:image/png;base64,')) throw Error('图片格式无效')
    bytes = toByteArray(g.photo.split(',')[1])
  } else {
    const id = g.asset
    if (id == null || !assets[id]) throw Error('没有单品照片')
    const cached = fabrics.get(id)
    if (cached) return cached
    if (id === 3) {
      const image = decodePng(await localBytes(require('../assets/p3.png')))
      const single = measureCloth(whiteBackgroundTee(image))
      fabrics.set(id, single)
      return single
    }
    bytes = await localBytes(assets[id])
  }
  const raw = decodePng(bytes)
  if (raw.channels !== 4 || raw.depth !== 8) throw Error('需要透明单品图')
  const surface = measureCloth({
    width: raw.width,
    height: raw.height,
    data: new Uint8Array(raw.data),
  })
  if (!g.photo && g.asset != null) fabrics.set(g.asset, surface)
  return surface
}
export async function localBytes(source: Parameters<typeof Asset.fromModule>[0]) {
  const asset = Asset.fromModule(source)
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri)
    if (!response.ok) throw Error('无法读取本地素材')
    return new Uint8Array(await response.arrayBuffer())
  }
  await asset.downloadAsync()
  if (!asset.localUri) throw Error('无法读取本地素材')
  return new File(asset.localUri).bytes()
}
