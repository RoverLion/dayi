import type { Garment } from './engine'
import type { Raster } from './vision'

// 仅内置的两件纯色毛衣重建整片织法。个人照片保留印花，按材质补微弱纤维起伏。
export function fabricMode(item?: Garment) {
  if (!item || item.slot === '鞋履' || item.slot === '包袋') return 0
  if (!item.photo && item.slot === '上衣') {
    if (item.asset === 0) return 1
    if (item.asset === 2) return 2
  }
  if (/针织|毛衫/.test(item.name + item.fabric)) return 3
  if (/牛仔|斜纹/.test(item.name + item.fabric)) return 4
  if (/西裤|西装/.test(item.name)) return 6
  if (/棉麻/.test(item.fabric)) return 7
  return 5
}

// 把四种近摄样本各自压到 512 方形。红绿是纱线与绞花两级坡度，蓝是保留暗部的纱线明度。
// 统一成二次幂尺寸，兼容 WebGL 1 的多级纹理限制。所有换装与旋转共用一次计算结果。
export function packWeaves(source: Raster): Raster {
  const { width, height, data } = source
  if (width < 32 || height < 32 || data.length !== width * height * 4)
    throw Error('织物图集格式无效')
  const size = 512,
    span = size * 2
  const packed = new Uint8Array(span * span * 4)
  const luma = new Float32Array(size * size)
  const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x)))
  for (let tile = 0; tile < 4; tile++) {
    const col = tile % 2,
      row = tile >> 1
    let mean = 0
    for (let y = 0; y < size; y++) {
      const sy = Math.floor((row + 0.012 + (0.976 * y) / size) * height * 0.5)
      for (let x = 0; x < size; x++) {
        const sx = Math.floor((col + 0.012 + (0.976 * x) / size) * width * 0.5)
        const offset = (sy * width + sx) * 4
        const value = 0.26 * data[offset] + 0.65 * data[offset + 1] + 0.09 * data[offset + 2]
        luma[y * size + x] = value
        mean += value
      }
    }
    mean /= luma.length
    for (let y = 0; y < size; y++) {
      const a = Math.max(0, y - 3) * size,
        b = Math.min(size - 1, y + 3) * size
      const c = Math.max(0, y - 12) * size,
        d = Math.min(size - 1, y + 12) * size
      const line = y * size
      for (let x = 0; x < size; x++) {
        const k = 4 * ((row * size + y) * span + col * size + x)
        const dx = luma[line + Math.max(0, x - 3)] - luma[line + Math.min(size - 1, x + 3)]
        const dy = luma[a + x] - luma[b + x]
        const dx2 = luma[line + Math.max(0, x - 12)] - luma[line + Math.min(size - 1, x + 12)]
        const dy2 = luma[c + x] - luma[d + x]
        packed[k] = byte(128 + dx * 0.93 + dx2 * 0.51)
        packed[k + 1] = byte(128 + dy * 0.93 + dy2 * 0.51)
        packed[k + 2] = byte(163 + 1.55 * (luma[line + x] - mean))
        packed[k + 3] = 255
      }
    }
  }
  return { width: span, height: span, data: packed }
}

// 麻花在纵向平移半个采样窗口交叉融合，避免整张样本上下镜像拼接时绞花倒转。
// 采样方向以衣片展开坐标为准。镜像边界处同时翻转坡度，避免相反光向的接缝。
// 螺纹门襟、内搭和树脂扣独立着色，优先保留用户拍摄的印花和材质底色。
// 包边上的针脚与罗纹用肩领展开坐标定位，转动时沿缝线保持连续。
export const fabricLight = `
uniform sampler2D swatches;
uniform int textile;
varying vec3 loom;
vec3 dressLight(vec3 N,vec3 light,vec3 dye,float edge,float rim,float bounce){
  vec3 H=normalize(light+vec3(0.,0.,1.));
  if(loom.z>3.5) {
    float fleck=.5+.5*sin(loom.x*2100.+sin(loom.y*900.)*5.);
    float highlight=pow(max(0.,dot(H,N)),65.);
    return dye*uv.w*(.65+.38*max(dot(light,N),0.)+.14*fleck)+vec3(.41,.34,.27)*highlight+.105*rim;
  }
  bool band=loom.z>1.5 && loom.z<2.5;
  bool inner=loom.z>2.5;
  bool knit=textile<=3 && !inner;
  bool cable=textile==1 && !band && !inner;
  vec2 tile=knit?(band?vec2(1.,0.):(cable?vec2(0.):vec2(0.,1.))):vec2(1.);
  vec2 p=vec2(loom.x,1.-loom.y);
  if(textile==4||textile==6)p.x-=p.y*.59;
  float span=knit?(cable?.099:(band?.08:.081)):(textile==4?.053:(textile==7?.054:.042));
  vec2 grid=p/span+vec2(.004,.124);
  vec2 wave=fract(grid*.5)*2.-1.;
  vec2 coord=(tile+.006+.988*(1.-abs(wave)))*.5;
  vec3 clothSample=texture2D(swatches,coord,-.72).rgb;
  vec2 direction=-sign(wave);
  if(cable){
    float a=fract(grid.y);
    float b=fract(grid.y+.5);
    float mixY=smoothstep(.14,.42,abs(a-.5));
    vec3 top=texture2D(swatches,vec2(coord.x,.043+.412*a),-.47).rgb;
    vec3 bottom=texture2D(swatches,vec2(coord.x,.043+.412*b),-.47).rgb;
    clothSample=mix(top,bottom,mixY);
    direction.y=1.;
  }
  vec2 slope=(clothSample.rg-.50196)*direction;
  vec3 T=normalize(cross(vec3(0.,cos(camera.y),sin(camera.y)),N)+vec3(.0001));
  vec3 B=cross(N,T);
  float cap=1.-.76*smoothstep(.761,.806,loom.y)*step(.5,loom.z)*(1.-step(1.5,loom.z));
  slope*=cap;
  vec3 yarn=normalize(N+(T*slope.x-B*slope.y)*(knit?.84:.56));
  float lightYarn=clamp((dot(yarn,light)+.16)/1.16,0.,1.);
  float soft=max(0.,dot(yarn,normalize(vec3(-.28,.22,.95))));
  float relief=(clothSample.b-.6392)*cap;
  float contrast=cable?.83:(knit?.86:(textile==4?.67:.47));
  float scatter=pow(1.-clamp(dot(yarn,H),0.,1.),1.7);
  vec3 lighting=vec3(.437,.458,.486)+.048*yarn.y+.09*bounce+.132*soft+vec3(.494,.478,.448)*lightYarn;
  float thread=fract(52.982*fract(dot(floor(loom.xy*1320.),vec2(.06711056,.00583715))))-.5;
  float tuft=knit?.044:(textile==7?.082:.041);
  float matte=smoothstep(.1,.5,dye.r);
  float grazing=pow(1.-clamp(abs(yarn.z),0.,1.),1.9);
  lighting+=vec3(.084,.072,.05)*grazing+(thread*tuft);
  if(textile==6) lighting+=.115*soft-.042;
  vec3 fuzz=sqrt(dye)*(.018*soft+scatter*.073+(knit?.107:.043)*rim);
  vec3 outgoing=dye*uv.w*lighting*(1.+contrast*relief)+fuzz+vec3(.053,.049,.043)*edge*mix(vec3(.28),sqrt(dye),.72);
  if(loom.z<-.5){
    float across=(loom.y-.84)*1000.;
    float stitches=pow(.5+.5*cos(loom.x*1580.),.74);
    float pin=exp(-6.*(across-2.24)*(across-2.24));
    float border=exp(-4.*(across-1.73)*(across-1.73));
    float ribs=.5+.5*sin(loom.x*2350.+.16*across);
    outgoing*=1.-.22*border+.095*(ribs-.5);
    outgoing+=sqrt(dye)*(.095*pin*stitches+.022*ribs*smoothstep(2.,4.,across));
  }
  return outgoing+(1.-matte)*(.018*soft+.026*relief);
}
`
