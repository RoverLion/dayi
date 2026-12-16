// 人脸推理在浏览器中运行。模型文件来自同源静态资源，不向服务端发送照片或关键点。
import { FaceLandmarker, FilesetResolver } from './vision_bundle.mjs'
window.dayiLandmarks = async function (input) {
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
