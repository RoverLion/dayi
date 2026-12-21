# 搭衣 DAYI

今天穿啥呢？从单件衣物照片建立衣柜，按风格、场景和预算搭配，再用男女模特旋转试穿。支持调整体型、替换单品和查看样例报价。本机网页还可以拟合本人脸模、按当前视角生成 AI 棚拍图。

## 快速启动 3D 试衣间

准备 Git、Node.js 24 和 npm。在功能分支上运行以下命令。

```sh
git clone --branch feat/dayi-v1 https://github.com/RoverLion/dayi.git
cd dayi
npm ci --legacy-peer-deps
npm run build:web
npm run preview
```

打开 [本机预览](http://127.0.0.1:4178)，点「今日 → 试穿这套 → 看上身」，拖动旋转或切换白模。要试自己的衣服，点「拍照或选图换装」，选择单件平铺图并确认版型。基础预览无需 Python、数据库或密钥。

## 开启本人脸模和 AI 棚拍

以下命令均在仓库根目录执行。**仅使用本人脸模**时，运行 `npm run local:face` 安装人脸和头发检测器，刷新本机预览，在「试穿这套 → 照片建脸」选一张正面单人照。照片用于估计脸型和五官，头发分割用于建议三维预设。单张照片无法准确还原侧脸和后脑。男女模特独立设置，刷新网页后清除。

无需上传照片或启动 AI 服务，也能手选 5 种脸型和多种发型。点「白模」查看光面无脸人台，保留身形与衣物。点「换回白模」看无衣物的完整人台，点「恢复穿搭」返回原组合。切回女模或男模查看五官和发型。Android 和 iOS 在「脸型发型」里手选，照片识别仅限本机网页。

在「体型设置」切换窄身、默认、丰满，或填写自己的尺寸。手臂粗细和袖管余量会随体型变化，臂围由身高和躯干尺寸估算。

**同时启用 AI 棚拍**时，使用 Windows PowerShell 并先安装 [uv](https://docs.astral.sh/uv/)。现有 npm 推理脚本使用 Windows 虚拟环境路径。

终端 A 首次安装并启动推理服务。安装会准备 Python 3.12、脸模检测器和约 1.08 GB 的图生图模型，存放在 `.local-ai/`。下载中断可重跑安装命令，后续只需执行第二行。

```powershell
npm run local:setup
npm run local:ai
```

可选运行 `npm run local:portrait` 安装约 340 MB 的 GFPGAN v1.4，重启 `npm run local:ai` 后生效。只增强预设模特的近正面，使用本人脸模时跳过。

配有 NVIDIA 显卡的 Windows x64 电脑可在完成 `local:setup` 后运行一次 `npm run local:cuda`，安装约 2.75 GB 的 PyTorch CUDA 12.8 安装包及依赖。安装位置为 `.local-ai/cuda-packages`，沿用原有模型。重启 `npm run local:ai`，在 [推理状态](http://127.0.0.1:4181/health) 中查看 `device`。自动模式优先使用 CUDA，未安装、加速不可用或可用显存不足时使用 CPU。因显存不足切换到 CPU 后，服务会在至少 60 秒后的下一个未命中缓存的任务上重新检查。手动指定 CPU 可在启动前设置 `$env:DAYI_DEVICE='CPU'`，恢复自动检测用 `$env:DAYI_DEVICE='AUTO'`。

本机测试的实测时间、样片位置与离线恢复步骤见[棚拍优化记录](docs/render-progress.md)。

终端 B 启动网页。若上面的预览仍在运行，直接刷新页面即可。

```sh
npm run build:web
npm run preview
```

[推理健康检查](http://127.0.0.1:4181/health) 的 `status` 和 [网页能力接口](http://127.0.0.1:4178/api/capabilities) 的 `localState` 均应为 `ready`。选择女模或男模，穿上单品，停稳后查看进度。白模或推理不可用时保留 3D 预览。

生成时可以去逛衣柜或切换浏览器标签。点底部「查看进度」或「查看成图」返回原机位。请保持网页打开、本机运行且服务在线，刷新或关闭网页会中断任务。换装、旋转或关闭精渲会取消旧任务。相同机位和穿搭会复用缓存，点「重新生成」可重绘。

等待过久可在试衣间点「取消生成」，保留原图或 3D 预览，之后再点「重新生成」。如需确认是否有任务积压，[网页能力接口](http://127.0.0.1:4178/api/capabilities) 的 `queued` 是该预览进程的等待数，[推理状态](http://127.0.0.1:4181/health) 的 `busy`、`stage` 和 `elapsedSeconds` 分别表示是否有正在运行的任务、当前阶段和任务耗时。进度查询暂时失败不会额外提交图片。

### 查看人像

在「试穿这套」选择女模或男模，点「看上身」和「自然棚拍」。生成后点「人像特写」，可放大检查眉眼、发丝和肤质，点「保存棚拍图」导出当前特写。点「返回上身」即可查看和保存完整上身图。两种构图共用同一次生成。

默认女模采用肩前长发。预设模特会额外渲染一张同角度的三维头部近景，在本机进行局部重绘和细节融合。本人照片拟合模式仅使用当前试穿主画面，不额外拍摄头部，不使用预设人物修复。AI 离线时仍可用「人像特写」检查 3D 模型。

## 前后端与技术栈

前端在根目录和 `src/`，本机后端在 `service/`。两者共用仓库根目录的 npm 命令，Python 依赖独立安装。

| 模块 | 入口与技术 |
| --- | --- |
| 跨端前端 | [App.tsx](App.tsx)、[src/](src/) · TypeScript 6、React 19.3、React Native 0.88、Expo SDK 58、React Native Web、Metro、Hermes |
| 界面与数据 | React Native SVG、Lucide、Safe Area、AsyncStorage、Expo 图片与文件选择、图像处理、fast-png、jpeg-js |
| 3D 试穿 | [src/studio.ts](src/studio.ts)、[src/studioForm.ts](src/studioForm.ts) · Expo GL、WebGL、GLSL、[Mint 人台与 MakeHuman 头部和手部](assets/figure/SOURCES.md)、参数化服饰、高斯发丝和 [Blender 参考网格批量校准](docs/implementation.md#批量校准后颈) |
| 网页后端 | [service/preview.mjs](service/preview.mjs)、[service/tryon.mjs](service/tryon.mjs) · Node.js 原生 HTTP，在本机 4178 端口提供静态页面和同源 API |
| 本人脸模 | [service/face.mjs](service/face.mjs)、[src/faceFit.ts](src/faceFit.ts)、[src/hairStyle.ts](src/hairStyle.ts) · MediaPipe Face Landmarker、Image Segmenter、WebAssembly、三维网格与高斯发丝 |
| 推理后端 | [service/local_ai.py](service/local_ai.py)、[service/identity.py](service/identity.py) · Python 3.12、OpenVINO GenAI 2026.5、LCM DreamShaper v7 INT8、可选 GFPGAN v1.4 与 [PyTorch CUDA](service/cuda_lcm.py)、NumPy、Pillow，在本机 4181 端口推理 |
| 测试 | Node.js Test Runner、Playwright Core、Python unittest |

## 开发与验证

| 用途 | 在仓库根目录执行 |
| --- | --- |
| Expo 开发服务或网页热更新 | `npm start` 或 `npm run web` |
| Android 模拟器或已连接设备 | 配置 Android SDK 并启动设备后运行 `npm run android` |
| iOS 模拟器 | 在安装 Xcode 的 macOS 上运行 `npm run ios` |
| 类型检查与单元测试 | 依次运行 `npm run check`、`npm test` |
| 网页交互与模特切换 | 安装 Chrome，先执行 `npm run build:web`，再执行 `npm run test:web`、`node tests/model-preview.mjs`、`node tests/nape-preview.mjs` |
| 本机 AI 回归 | 导出网页、安装 Chrome 并启动推理服务后，运行 `npm run test:local` |
| 人像对照 | 运行 `node tests/photo-quality.mjs` 验证男女自然棚拍、特写导出与缓存。新旧截图齐全后，用浏览器打开 [对照页](tests/photo-compare.html) |
| 导出移动端资源 | `npm run build:native` 输出到 `dist/native/`，生成 APK 或 IPA 还需原生构建和签名 |

Expo 开发服务和原生端当前提供 3D 试穿，脸模与 AI 棚拍需使用 `npm run preview`。若预览未显示最新代码，重新运行 `npm run build:web` 并刷新页面。端口占用时可在 PowerShell 运行 `$env:PORT='4179'` 后启动预览，改用对应端口访问。不同端口的浏览器数据相互独立。

## 数据与限制

- 衣柜和体型档案保存在本机，未额外加密。本人脸模只保留在页面内存，刷新即清除。启用 AI 后，含拟合脸部和衣物的当前 3D 画面会送到本机推理服务。
- 商品、报价和购买跳转均为演示。衣服版型来自估算，AI 可能改变面孔或服装细节，尺码仍需核对实物。
- 代码采用 [Apache-2.0](LICENSE)。详见[实现与调试](docs/implementation.md)、[人体素材来源及许可](assets/figure/SOURCES.md)和[图生图模型卡](https://huggingface.co/OpenVINO/LCM_Dreamshaper_v7-int8-ov)。使用或分发素材与权重前请核对各自许可。
