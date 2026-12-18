import { encode } from 'fast-png'
import { fromByteArray } from 'base64-js'

export type Pixels = { width: number; height: number; rgba: Uint8Array }
export type GuideTarget = 'body' | 'head'
export type Capture = (target: GuideTarget) => Pixels | undefined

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

// 两次读取在同一个同步回调内完成，转台和模型不会在两帧之间更新。
export function captureRequest<T extends { yaw: number; personal?: boolean }>(
  capture: Capture,
  fields: T,
) {
  const body = { ...fields, guide: guideUri(capture('body')) }
  if (!fields.personal && Math.min(fields.yaw, 360 - fields.yaw) < 106) {
    try {
      const head = capture('head')
      if (head?.width === 512 && head.height === 512) {
        const both = JSON.stringify({ ...body, headGuide: guideUri(head) })
        // 本机代理按 UTF-8 字节数限流，单品标签可能含中文。
        if (new TextEncoder().encode(both).byteLength <= 3_600_000) return both
      }
    } catch {
      // 低显存设备分配近景缓冲或读回失败，仍可使用已经拍好的主图。
    }
  }
  return JSON.stringify(body)
}
