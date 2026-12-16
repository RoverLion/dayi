import type { ExpoWebGLRenderingContext as GL } from 'expo-gl'

// 统一分配颜色与深度缓冲，显存不足或设备不支持时由调用方跳过对应效果。
export function renderTarget(gl: GL, width: number, height: number, linear = true) {
  const frame = gl.createFramebuffer(),
    buffer = gl.createRenderbuffer(),
    map = gl.createTexture()
  const release = () => {
    gl.deleteTexture(map)
    gl.deleteRenderbuffer(buffer)
    gl.deleteFramebuffer(frame)
  }
  if (!frame || !buffer || !map) {
    release()
    return
  }
  let supported = false
  try {
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, map)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    for (const mode of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, mode, linear ? gl.LINEAR : gl.NEAREST)
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE)
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer)
    supported = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  } catch {
    supported = false
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
  }
  if (!supported) {
    release()
    return
  }
  return {
    release,
    bind(unit: number) {
      gl.activeTexture(unit)
      gl.bindTexture(gl.TEXTURE_2D, map)
      gl.activeTexture(gl.TEXTURE0)
    },
    paint(draw: () => void, preserve = false) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      try {
        gl.viewport(0, 0, width, height)
        gl.clearColor(1, 1, 1, 1)
        gl.clear(preserve ? gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        draw()
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      }
    },
  }
}

// 移动端按物理像素设置上限。低分辨率预览静止时每像素取四个样本，拖动时直出。
export function sampling(width: number, height: number) {
  const edge = Math.max(width, height)
  const zoom = width * height <= 420000 && edge <= 960 ? 2 : 1
  const depthScale = Math.min(1.5, 1024 / Math.max(1, edge))
  return {
    zoom,
    width: Math.max(1, Math.round(width * depthScale)),
    height: Math.max(1, Math.round(height * depthScale)),
  }
}
