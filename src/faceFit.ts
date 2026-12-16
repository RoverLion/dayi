import { isClay, isMale, type Human, type Model } from './human.ts'
import { portraitTone } from './skin.ts'
import { calculateNormals, vertexFloats as stride } from './tailor.ts'
import type { Raster } from './vision'

type Landmark = { x: number; y: number; z: number }
type Tone = [number, number, number]
export type FaceFit = {
  texture: Raster
  skin: Tone
  shape: {
    width: number
    jaw: number
    chin: number
    spacing: number
    eye: number
    nose: number
    depth: number
    noseY: number
    lips: number
    lipY: number
    leftCorner: number
    rightCorner: number
  }
}

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const bell = (x: number) => Math.exp(-x * x)
const byte = (x: number) => Math.round(clamp(x, 0, 255))
const size = 384
const rows = 512
const center = 391 / 2
// 双眼间距在模型中约为身高的 3.66%。嘴角倾斜分配到几何，纹理只保留余下的唇线弧度。
const eyeSpan = 0.0366
const cornerWeight = (x: number) => smooth(0.04, 0.39, x) * smooth(0.72, 0.44, x)

// 先在真实像素坐标中消除侧倾，再以双眼中心距离为单位测量，避免竖图被横向拉伸。
export function fitPortrait(points: Landmark[], raw: Raster): FaceFit {
  const { width, height, data } = raw
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    data.length !== width * height * 4 ||
    Math.max(width / height, height / width) > 4
  )
    throw Error('照片尺寸异常，请选择正常比例的正面照')
  if (
    points.length !== 478 ||
    points.some(
      (p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z),
    )
  )
    throw Error('五官识别不完整，请换一张清晰的正面照')
  const rawPoints = points.map((p) => ({ x: p.x * width, y: p.y * height, z: p.z * width }))
  const eyeCenter = (a: number, b: number, iris: number) => {
    const at = (k: keyof Landmark) =>
      mix((rawPoints[a][k] + rawPoints[b][k]) / 2, rawPoints[iris][k], 0.8)
    return { x: at('x'), y: at('y'), z: at('z') }
  }
  const left = eyeCenter(33, 133, 468)
  const right = eyeCenter(362, 263, 473)
  const dx = right.x - left.x,
    dy = right.y - left.y
  const span = Math.hypot(dx, dy)
  const cx = (right.x + left.x) / 2,
    cy = (right.y + left.y) / 2
  if (span < 44) throw Error('人脸太小，请靠近镜头，让脸部占据更多画面')
  if (Math.abs(Math.atan2(dy, dx)) > 0.31 || Math.abs(right.z - left.z) > 0.34 * span)
    throw Error('请摆正头部，双眼正对镜头')
  const p = rawPoints.map(({ x, y, z }) => ({
    x: ((x - cx) * dx + (y - cy) * dy) / (span * span),
    y: ((y - cy) * dx - (x - cx) * dy) / (span * span),
    z: z / span,
  }))
  const across = (a: number, b: number) => p[b].x - p[a].x
  const faceWidth = across(234, 454)
  const faceHeight = p[152].y - p[10].y
  const nose = p[2].y
  const mouth = (p[13].y + p[14].y) / 2
  const jawWidth = across(172, 397)
  const nostrils = across(98, 327)
  const lips = across(61, 291)
  const eyeWidth = (across(33, 133) + across(362, 263)) / 2
  if (
    [10, 152, 234, 454, 33, 263, 61, 291].some((i) => {
      const q = points[i]
      return q.x < 0 || q.x > 1 || q.y < 0 || q.y > 1
    })
  )
    throw Error('请让额头、两颊和下巴完整入镜')
  if (
    Math.abs(p[1].x) > 0.19 ||
    Math.abs(p[454].z - p[234].z) > 0.64 ||
    nose < 0.37 ||
    nose > 0.98 ||
    Math.abs(p[33].y - p[263].y) > 0.14
  )
    throw Error('请正对镜头，避免侧脸、仰头或低头')
  if (
    faceWidth < 1.65 ||
    faceWidth > 2.95 ||
    faceHeight / faceWidth < 0.99 ||
    faceHeight / faceWidth > 1.78 ||
    p[10].y > -0.7 ||
    p[152].y < 1.15 ||
    mouth < nose + 0.13 ||
    mouth > p[152].y - 0.25 ||
    lips < 0.42 ||
    lips > 1.28 ||
    jawWidth / faceWidth < 0.48 ||
    jawWidth / faceWidth > 1.1 ||
    nostrils < 0.24 ||
    nostrils > 0.9 ||
    eyeWidth < 0.25 ||
    eyeWidth > 0.75
  )
    throw Error('脸部比例异常，请使用无遮挡、无拉伸的单人正面照')
  if (p[14].y - p[13].y > 0.14) throw Error('请自然闭嘴，避免大幅张口影响试穿效果')

  // 比例限制在当前头型可承受的范围内。面宽与眼距独立，避免鼻梁跟着双眼一起变宽。
  const corner = (index: number) => clamp((mouth - p[index].y) * eyeSpan * 0.72, -0.0024, 0.0024)
  const shape = {
    width: clamp((faceWidth / faceHeight - 0.824) * 0.38, -0.062, 0.06),
    jaw: clamp((jawWidth / faceWidth - 0.78) * 0.43, -0.09, 0.095),
    chin: clamp((p[152].y - mouth - 0.62) * 0.017, -0.003, 0.003),
    spacing: clamp((2.225 / faceWidth - 1) * 0.56, -0.09, 0.09),
    eye: clamp((eyeWidth - 0.44) * 0.82, -0.08, 0.09),
    nose: clamp((nostrils - 0.53) * 0.86, -0.16, 0.16),
    depth: clamp(((p[98].z + p[327].z) / 2 - p[1].z - 0.19) * 0.016, -0.0028, 0.003),
    noseY: clamp((nose - 0.81) * 0.014, -0.0028, 0.0028),
    lips: clamp((lips - 0.835) * 0.6, -0.14, 0.15),
    lipY: clamp((mouth - 1.13) * 0.014, -0.0028, 0.0028),
    leftCorner: corner(61),
    rightCorner: corner(291),
  }

  // 以鼻翼外侧和颧骨之间的两个小区域估计肤色，压低左右来光差异。
  const cheeks = [-1, 1].map((sign) => {
    const rgb: Tone = [0, 0, 0]
    let count = 0
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) {
        const u = sign * 0.59 + 0.021 * i,
          v = 0.39 + 0.02 * j
        const x = Math.floor(cx + u * dx - v * dy),
          y = Math.floor(cy + v * dx + u * dy)
        const k = 4 * (y * width + x)
        if (x < 0 || x >= width || y < 0 || y >= height || data[k + 3] < 210) continue
        for (let c = 0; c < 3; c++) rgb[c] += data[k + c]
        count++
      }
    if (count < 45) throw Error('脸部区域不完整，请更换照片')
    for (let c = 0; c < 3; c++) rgb[c] /= count
    return rgb
  })
  const luminance = (c: Tone) => 0.25 * c[0] + 0.65 * c[1] + 0.1 * c[2]
  const a = luminance(cheeks[0]),
    b = luminance(cheeks[1])
  const light = (a + b) / 2
  if (light < 25 || light > 247) throw Error('脸部曝光异常，请在柔和光线下拍摄')
  const gain = clamp((light * 0.8 + 35) / light, 0.9, 1.28)
  const skin: Tone = [0, 0, 0]
  for (let k = 0; k < 3; k++) skin[k] = byte(((cheeks[0][k] + cheeks[1][k]) * gain) / 2)

  // 只留双颊以内的局部纹理。双眼、鼻底、唇缝和下巴分别与 humanMesh 的 UV 锚点配准。
  const texture = { width: size, height: rows, data: new Uint8Array(size * rows * 4) }
  const lines = [
    [115, p[10].y],
    [222, 0],
    [313.5, clamp(p[1].y, nose - 0.14, nose - 0.025)],
    [359, mouth],
    [438, p[152].y],
  ]
  for (let row = 0; row < rows; row++) {
    const y = row + 0.5
    const n = y < 222 ? 0 : y < 313.5 ? 1 : y < 359 ? 2 : 3
    const start = lines[n],
      end = lines[n + 1]
    const v = mix(start[1], end[1], (y - start[0]) / (end[0] - start[0]))
    const noseBand = bell((y - 313.5) / 27)
    const lipBand = bell((y - 359) / 30)
    const eyeBand = bell((y - 222) / 35)
    const chin = smooth(300, 436, y)
    const half = mix(faceWidth, jawWidth, chin) * 0.5
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5 - center) / 123
      const extent = Math.hypot(x / 1.07, (y - 245) / 190)
      const mixIn = 1 - smooth(0.8, 1, extent)
      const index = (row * size + col) * 4
      texture.data[index + 3] = 255
      if (!mixIn) {
        for (let c = 0; c < 3; c++) texture.data[index + c] = skin[c]
        continue
      }
      const side = Math.abs(x)
      const eye = eyeBand * bell((side - 0.5) / 0.36)
      const wing = noseBand * bell(x / 0.48)
      const lip = lipBand * bell(x / 0.63)
      const u =
        x * mix(1, half / 1.1, smooth(0.55, 1.08, side)) +
        Math.sign(x) * (side - 0.5) * (eyeWidth / 0.44 - 1) * eye +
        (p[2].x + x * (nostrils / 0.54 - 1)) * wing +
        ((p[61].x + p[291].x) / 2 + x * (lips / 0.836 - 1)) * lip
      const luma = clamp(light / Math.max(1, mix(a, b, smooth(-0.63, 0.63, u))), 0.79, 1.28)
      const lift = x < 0 ? shape.leftCorner : shape.rightCorner
      const sampleY = v - (lift / eyeSpan) * cornerWeight(side) * lipBand
      const sx = clamp(cx + u * dx - sampleY * dy - 0.5, 0, width - 1.001)
      const sy = clamp(cy + u * dy + sampleY * dx - 0.5, 0, height - 1.001)
      const ix = Math.floor(sx),
        iy = Math.floor(sy)
      const i = (iy * width + ix) * 4,
        j = i + width * 4
      for (let c = 0; c < 3; c++) {
        const first = mix(data[i + c], data[i + 4 + c], sx - ix)
        const last = mix(data[j + c], data[j + 4 + c], sx - ix)
        const value = mix(first, last, sy - iy) * luma * gain
        texture.data[index + c] = byte(mix(skin[c], value, (mixIn * data[i + 3]) / 255))
      }
    }
  }
  return { texture, skin, shape }
}

// 沿用着色器以左右半区区分头型的约定，每份人像单独分配纹理，不写入公共图集。
function faceAtlas(fit: FaceFit, male: boolean): Raster {
  const data = new Uint8Array(size * rows * 8)
  for (let y = 0; y < rows; y++) {
    let row = y
    if (male) {
      if (y < 207) row = y + 15
      else if (y < 302) row = mix(222, 313.5, (y - 207) / 95)
      else if (y < 355.5) row = mix(313.5, 359, (y - 302) / 53.5)
      else row = y + 3.5
    }
    // 男模的面中线为 1155/2，比左半图的中心锚点向左偏两像素。
    const skip = male ? 2 : 0
    const offset = clamp(Math.round(row), 0, rows - 1) * size * 4
    const start = y * size * 8 + (male ? size : 0) * 4
    data.set(fit.texture.data.subarray(offset + skip * 4, offset + size * 4), start)
    if (male) data.set(fit.texture.data.subarray(offset, offset + 8), start + (size - skip) * 4)
  }
  return { width: size * 2, height: rows, data }
}

// 仅对刚创建的人体网格执行一次。眼睑、眼球、睫毛与眉片共用相同的空间变换。
export function applyPortrait(human: Human, fit: FaceFit, model: Model): Human {
  const male = isMale(model)
  const white = isClay(model)
  const eyeY = male ? 0.92985 : 0.92982
  const lipY = male ? 0.888 : 0.8902
  const f = fit.shape
  const reference = portraitTone(human.parts[0].texture, male)
  const color = fit.skin.map((v, k) => clamp(v / reference[k], 0.3, 1.24))
  for (let part = 0; part < Math.min(4, human.parts.length); part++) {
    const mesh = human.parts[part]
    if (part === 0 && !white) mesh.texture = faceAtlas(fit, male)
    const v = mesh.vertices
    for (let i = 0; i < v.length; i += stride) {
      const x = v[i],
        y = v[i + 1] + 0.5,
        z = v[i + 2]
      if (!white && !part) {
        const amount = smooth(0.2, 0.55, v[i + 6])
        for (let k = 0; k < 3; k++) v[i + 6 + k] *= mix(1, color[k], amount)
      }
      if (y < 0.864 || y > 0.979 || z < 0.002) continue
      const side = Math.abs(x)
      const front = smooth(0.002, 0.035, z) * smooth(0.864, 0.879, y) * smooth(0.979, 0.955, y)
      const jaw = bell((y - 0.891) / 0.018) * smooth(0.01, 0.03, side)
      const cheek = bell((y - 0.913) / 0.035) * smooth(0.017, 0.033, side)
      const orbit = smooth(0.021, 0.009, Math.abs(y - eyeY)) * smooth(0.037, 0.028, side)
      const nose = bell(x / 0.012) * bell((y - 0.904) / 0.01)
      const mouth = bell(x / 0.019) * bell((y - lipY) / 0.009)
      const chin = bell((y - 0.872) / 0.011) * bell(x / 0.024)
      const shift =
        Math.sign(x) *
        (0.0183 * f.spacing + (side - 0.0183) * f.eye) *
        smooth(0, 0.009, side) *
        orbit
      v[i] += front * (x * (f.width * cheek + f.jaw * jaw + f.nose * nose + f.lips * mouth) + shift)
      // 女模和男模的基础唇缝分别向下和向上弯曲。先消除模板偏移，再按本人左右嘴角校准。
      const corner = (x < 0 ? f.leftCorner : f.rightCorner) + (male ? -0.00094 : 0.00128)
      const lipBand = bell((y - lipY) / 0.009)
      const line = f.lipY * smooth(0.026, 0.014, side) - corner * cornerWeight(side / eyeSpan)
      v[i + 1] -= front * (f.chin * chin + f.noseY * nose + line * lipBand)
      v[i + 2] += front * (f.depth * nose + 0.004 * f.width * cheek)
    }
    for (let i = 0; i < v.length; i += stride) v[i + 3] = v[i + 4] = v[i + 5] = 0
    calculateNormals(v, mesh.indices)
  }
  return human
}
