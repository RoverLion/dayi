# 试衣间模特素材

本目录中的 portrait.png 是为本项目生成的两位虚构成年模特的面部基色图集，由 OpenAI 图像生成工具创建，尺寸为 1536×1024。项目会在确定站姿前，按眼、鼻、嘴的位置固定三维头部的纹理坐标。此文件不属于下述素材包，也不会被编译脚本重写。

两套人体网格、发型、眉睫、眼球和基础肤色来源为 [MakeHuman 核心素材](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md) 和 [MakeHuman System Assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) 中的 CC0 版本。原作者及贡献者包括 MakeHuman Community、Data Collection AB、Joel Palmius、Jonas Hauquier、Manuel Bastioni。参见 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。没有打包 MakeHuman 应用程序、插件或用户上传的社区衣物。

## 光面人台与试穿身体

女模网格取自 [Mint Store Display Mannequin](https://mint.gg/free-3d-models/store-display-mannequin)，模型页标注 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。男模用同一网格调整肩、胸、腰、髋和四肢比例。原始 GLB 的 SHA256 为 `e6378e53bdef3fe54d19cc72eeb51997597ff726a9cdada1f704554d93d7497d`。在项目根目录运行以下命令可离线重新生成。

```sh
node scripts/compile-store.cjs /path/to/store-display-mannequin.glb
```

脚本先校验输入，合并纹理拆点，移除底座和支架，补齐脚底，计算手臂权重。生成的 `storeFemale.json` 和 `storeMale.json` 各有 8,399 个顶点、16,794 个三角面。每个顶点占 14 字节，位置为有符号小端 16 位整数，按身高归一化并乘以 29000，字节 10 为手臂权重。第二段保存小端 16 位三角形索引。

白模直接显示人台。彩色男女模使用同一身体，保留下列 MakeHuman 素材的头部、眼睛、发型及手部，沿颈部和前臂接合。全身预览不读取外部候选头模或远端模型。

## 重新生成头部和手部的源网格

运行应用只需要本目录的 JSON 和 PNG。重新生成时在项目外准备一个空素材目录。将下列文件放在同一级目录，保留大小写。

| [上游 makehuman/data](https://github.com/makehumancommunity/makehuman/tree/master/makehuman/data) 内的文件 | 本地文件名 |
| --- | --- |
| 3dobjs/base.obj | base.obj |
| targets/macrodetails/asian-female-young.target | female.target |
| targets/macrodetails/asian-male-young.target | male.target |
| rigs/default.mhskel | rig.json |
| rigs/default_weights.mhw | weights.json |

从[系统素材 CC0 包](https://files2.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip)提取这些文件，去掉路径层级。

- 两套皮肤使用 young_asian_female 和 young_asian_male 内的 young_lightskinned_female_diffuse3.png 和 young_lightskinned_male_diffuse3.png。
- 眼球使用 high-poly.obj、high-poly.mhclo、brown_eye.png。
- 眉睫使用 eyebrow011 和 eyelashes01 各自的 .obj、.mhclo 和 .png。
- 发型使用 long01 和 short02 各自的 .obj、.mhclo 和 _diffuse.png。

安装锁定依赖后，在项目根目录执行 `node scripts/compile-model.cjs <素材目录>`，脚本会覆盖本目录的模型和纹理。编译时使用 fast-png 和锁文件中已有的 pngjs。确认无误后执行 `npm test`、`npm run build:web` 和 `node tests/model-preview.mjs`，检查 screenshots 中的正、侧、背与近景截图。

## 数据组织

编译器根据骨骼权重把手臂放下，用三角形重心坐标适配眉睫、眼球与头发，剔除始终被衣服覆盖的身体内部面。每个 JSON 按身体、眼睛、眉毛、睫毛、头发的顺序保存五组 Base64 顶点和索引。单个顶点为 14 字节，依次是三个 int16 坐标、两个 uint16 纹理坐标、一个 uint8 手臂权重和三个 uint8 颜色值。三角形索引为 uint16，均为小端。面部使用 portrait.png，编译脚本保留的两个 *Face.png 为旧版参考贴图，不随应用加载。发型、眉睫和眼睛分别读取对应 PNG。细发丝高斯由 src/fibers.ts 在本地生成。打底短袖和短裤由试衣间运行时生成。用户图片和测量值不写入这些文件。