import { encode } from 'fast-png'
import { fromByteArray } from 'base64-js'

export type Pixels = { width: number; height: number; rgba: Uint8Array }
export function guideUri(frame: Pixels | undefined) {
  if (!frame) throw Error('视角读取失败')
  const { width, height, rgba } = frame
  if (rgba.length !== width * height * 4 || !rgba.some((v) => v !== 0)) throw Error('视角读取失败')
  // WebGL 从左下角开始读，PNG 的首行是画面上方。
  const data = new Uint8Array(rgba.length),
    row = width * 4
  for (let i = 0; i < height; i++)
    data.set(rgba.subarray(i * row, (i + 1) * row), (height - 1 - i) * row)
  return 'data:image/png;base64,' + fromByteArray(encode({ width, height, data, channels: 4 }))
}
