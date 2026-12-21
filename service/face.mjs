// 人脸推理在浏览器中运行。模型文件来自同源静态资源，不向服务端发送照片或关键点。
export const hairModel = {
  name: 'hair_segmenter.tflite',
  sha256: '2628cf3ce5f695f604cbea2841e00befcaa3624bf80caf3664bef2656d59bf84',
}

async function dayiLandmarks(input) {
  const { FaceLandmarker, FilesetResolver } = await import('./vision_bundle.mjs')
  const wasm = await FilesetResolver.forVisionTasks('/face')
  const detector = await FaceLandmarker.createFromOptions(wasm, {
    baseOptions: { modelAssetPath: '/face/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'IMAGE',
    numFaces: 2,
    minFaceDetectionConfidence: 0.58,
    minFacePresenceConfidence: 0.55,
  })
  try {
    return detector.detect(input).faceLandmarks
  } finally {
    detector.close()
  }
}

// 以两侧颧骨为横轴，在像素空间消除头部侧倾。分割模型只标记头发，发型是轮廓建议。
export function inferHairStyle(mask, width, height, points) {
  if (!mask || mask.length !== width * height || points?.length !== 478) return
  const pixel = (i) => [points[i]?.x * width, points[i]?.y * height]
  const [lx, ly] = pixel(234)
  const [rx, ry] = pixel(454)
  const cx = (lx + rx) / 2
  const cy = (ly + ry) / 2
  const dx = rx - lx
  const dy = ry - ly
  const span = Math.hypot(dx, dy)
  const [chinX, chinY] = pixel(152)
  const chin = ((chinY - cy) * dx - (chinX - cx) * dy) / (span * span)
  if (!(span >= 60 && dx > 0.8 * span && chin > 0.42 && chin < 1.05)) return

  // 固定密度抽样。超出画面的区域缺乏证据，不能当作露出的耳朵或脖子。
  const coverage = (x0, x1, y0, y1) => {
    let hair = 0
    let visible = 0
    const n = 24
    for (let row = 0; row < n; row++) {
      const v = y0 + ((row + 0.5) * (y1 - y0)) / n
      for (let col = 0; col < n; col++) {
        const u = x0 + ((col + 0.5) * (x1 - x0)) / n
        const x = Math.floor(cx + u * dx - v * dy)
        const y = Math.floor(cy + u * dy + v * dx)
        if (x < 0 || x >= width || y < 0 || y >= height) continue
        visible++
        if (mask[y * width + x] === 1) hair++
      }
    }
    return visible >= 0.82 * n * n ? hair / visible : NaN
  }
  const temples = [-1, 1].map((s) => coverage(0.42 * s, 0.63 * s, -0.42, -0.08))
  if (!(Math.min(...temples) > 0.06 && coverage(-0.2, 0.2, 0, 0.34 * chin) < 0.08)) return
  const sides = [-1, 1].map((s) => ({
    ear: coverage(0.48 * s, 0.7 * s, 0, 0.37 * chin),
    jaw: coverage(0.4 * s, 0.82 * s, 0.41 * chin, 0.82 * chin),
    neck: coverage(0.27 * s, 0.77 * s, 0.96 * chin, 1.32 * chin),
  }))
  if (sides.every(({ ear, jaw, neck }) => ear > 0.13 && jaw > 0.18 && neck > 0.12))
    return 'long'
  // 齐耳短发在耳侧仍有明显发量，贴耳短发则从饱满的鬓角迅速变细。
  if (
    sides.every(({ ear, jaw, neck }, i) =>
      (ear > 0.13 || (temples[i] > 0.68 && ear > 0.01)) && jaw < 0.08 && neck < 0.035,
    )
  )
    return 'short'
  // 耳侧收窄，下方仅一侧出现明显发束。仅凭两侧空白无法区分短发和后束发。
  if (
    sides.every(({ ear }) => ear < 0.12) &&
    sides.some(({ jaw }) => jaw > 0.25) &&
    sides.some(({ jaw }) => jaw < 0.045)
  )
    return 'tied'
  // 鬓角遮耳时，侧束的一边从耳侧延伸到下颌外，另一边迅速收窄。
  // 用取样区宽度估算实际发束宽度，要求两边的发量优势发生反转，且颈部可见。
  if (sides.every(({ ear, neck }) => ear > 0.12 && neck < 0.055)) {
    const [tail, other] = sides.sort((a, b) => a.ear - b.ear)
    const retained = ({ ear, jaw }) => (jaw * (0.82 - 0.4)) / (ear * (0.7 - 0.48))
    if (
      (other.ear > tail.ear * 1.35 || (other.ear > tail.ear && tail.jaw > other.jaw * 2)) &&
      tail.jaw > Math.max(0.15, other.jaw * 1.35) &&
      retained(tail) > 0.9 &&
      retained(other) < 0.65
    )
      return 'tied'
  }
}

async function dayiHair(input, points) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return
  try {
    const response = await fetch('/face/' + hairModel.name, { mode: 'same-origin', redirect: 'error' })
    if (!response.ok) return
    const buffer = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))
    if (Array.from(digest, (v) => v.toString(16).padStart(2, '0')).join('') !== hairModel.sha256)
      return
    const { ImageSegmenter, FilesetResolver } = await import('./vision_bundle.mjs')
    const wasm = await FilesetResolver.forVisionTasks('/face')
    const segmenter = await ImageSegmenter.createFromOptions(wasm, {
      baseOptions: { modelAssetBuffer: new Uint8Array(buffer), delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    })
    try {
      let hint
      segmenter.segment(input, ({ categoryMask: mask }) => {
        hint = inferHairStyle(mask.getAsUint8Array(), mask.width, mask.height, points)
      })
      return hint
    } finally {
      segmenter.close()
    }
  } catch {
    // 可选模型、浏览器或本机算力不可用时保留手动选择，不影响人脸拟合。
    return undefined
  }
}

if (typeof window !== 'undefined') {
  window.dayiLandmarks = dayiLandmarks
  window.dayiHair = dayiHair
}
