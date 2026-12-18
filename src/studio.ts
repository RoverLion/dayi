import type { ExpoWebGLRenderingContext as GL } from 'expo-gl'
import type { GuideTarget } from './angles'
import { knitRelief, woolCloud, combineClouds } from './nap'
import { fabricLight, fabricMode } from './textile'
import { portraitLight } from './portrait'
import { skinGrain } from './skin'
import type { Raster } from './vision'
import { finishLight, pixelOffsets } from './film'
import { refineSurface } from './surface'
import { studioLens } from './splats'
import { hairCloud } from './fibers'
import { splatLayer } from './splatLayer'
import { renderTarget, sampling } from './light'
import { patternOf } from './fitting'
import { stand, poseHair } from './pose'
import { vertexFloats, type Mesh, type Figure } from './tailor'

import {
  lampSize as lightSize,
  lampScale as lightScale,
  lampYaw,
  lampPitch,
  lampSpace,
  penumbra,
} from './softbox'

const vertex = `
precision highp float;
const float lens=${studioLens};
attribute vec3 position,normal,tone,stitch;
varying vec3 loom;
attribute vec4 pattern;
uniform vec3 camera;
uniform vec2 scale,subpixel;
uniform bool backdrop;
uniform mediump int pass;
varying vec3 n,base,lightSpace,keyLight;
varying vec4 uv;
varying vec2 scene;
${lampSpace}
vec3 turntable(vec3 v){
 float c=cos(camera.x),s=sin(camera.x);
 return vec3(v.x*c+v.z*s,v.y,v.z*c-v.x*s);
}
vec3 incline(vec3 r){
 float u=cos(camera.y),w=sin(camera.y);
 return vec3(r.x,r.y*u-r.z*w,r.z*u+r.y*w);
}
void main(){
 vec3 model=turntable(position);
 vec3 point=incline(model);
 gl_Position=backdrop?vec4(position.xy,.99,1.):vec4(vec2(point.x,point.y-camera.z)*scale,-point.z,1.-lens*point.z);
 if(!backdrop&&pass==0)gl_Position.xy+=subpixel*gl_Position.w;
 n=incline(turntable(normal));
 lightSpace=projectLight(model);
 keyLight=incline(ray);
 if(pass==1)gl_Position=vec4(lightSpace,1.);
 base=tone;
 uv=pattern;
 loom=stitch;
 scene=position.xy/scale+vec2(0.,camera.z);
}`
// WebGL 1 的着色器源码只使用 ASCII，中文说明留在外层。
// 按三角形朝向处理双面光照，避免肩部平滑法线随相机越过侧面时突然翻转。
// 按脚尖、足弓和后跟的实际投影定位脚底阴影，高光滚降保留白色织物细节。
// 接触阴影在视空间按距离衰减，主光与灯位对齐，材质分别使用皮肤包裹光与织物绒光。
// 脸部、下颌和颈侧使用较宽的柔光源，避免投影掠过喉部时留下硬斜线。
// 离屏引导图使用透明度的低位标记深度测试后可见的包和鞋，RGB 仍为原始着色。
// 短发按后颈弧度和发丝方向渐疏，投影和可见面使用同一覆盖率。
const fragment = `
precision highp float;
const float lens=${studioLens};
uniform sampler2D cloth,lightDepth,viewDepth,skinDetail;
uniform bool shadows,contacts,fineShadow,parallelFeet;
uniform float phase;
uniform vec2 pixel,scale;
float hairAlpha(vec4 sampleColor,vec4 mapping,vec3 point){
  if(mapping.z<.5){
    if(mapping.w<.34) return sampleColor.a;
    float across=atan(point.x+.003,-point.z)*86.+point.y*114.;
    float strand=fract(52.982*fract(floor(across*1.86)*.06711056));
    float edge=mapping.w+.066*sin(across*.48)+.033*cos(across*.77);
    return sampleColor.a*(1.-smoothstep(.34,.97,edge-.365*strand));
  }
  float tips=smoothstep(.47,.999,mapping.w);
  float fiber=fract(32.41*fract(floor(mapping.x*1160.)*.13837));
  float temple=smoothstep(-.016,.009,point.z);
  float taper=(1.-smoothstep(.395,.417,point.y))*smoothstep(.026,.034,point.x);
  float wisp=temple*mapping.z*taper*(.85+.6*taper);
  float fringe=smoothstep(.0,.76,max(tips,wisp)-.63*fiber);
  return sampleColor.a*(1.-fringe);
}
float contact(vec3 N){
  vec2 screen=gl_FragCoord.xy*pixel;
  float occ=0.;
  for(int i=0;i<12;i++){
    float a=float(i)*2.4+phase*1.570796;
    float r=.0026+.00192*float(i);
    vec2 delta=vec2(cos(a),sin(a))*r;
    vec2 rg=texture2D(viewDepth,screen+delta*scale*.5).rg;
    float z0=1.-2.*gl_FragCoord.z;
    float z1=1.-2.*(rg.r+rg.g/255.);
    float w0=1./(1.+lens*z0),w1=1./(1.+lens*z1);
    vec3 step3=vec3(delta*w1+(screen*2.-1.)/scale*(w1-w0),z1*w1-z0*w0);
    float distance3=length(step3);
    float facing=max(0.,dot(step3,N)/max(.00001,distance3)-.097);
    occ+=facing*(1.-smoothstep(.018,.053,distance3));
  }
  return min(.46,occ/12.);
}
${penumbra}
uniform int kind;
uniform bool backdrop;
uniform mediump int pass;
uniform vec3 camera;
varying vec3 n,base,lightSpace,keyLight;
varying vec4 uv;
varying vec2 scene;
${fabricLight}
${finishLight}
void main(){
 if(pass==4){
   gl_FragColor=vec4(texture2D(cloth,gl_FragCoord.xy*pixel).rgb,1./max(phase,1.));
   return;
 }
 if(pass==3) {
   gl_FragColor=vec4(resolvePhoto(gl_FragCoord.xy*pixel),1.);
   return;
 }
 if(backdrop){
   float cr=cos(camera.x),sr=sin(camera.x),ct=cos(camera.y),st=sin(camera.y);
   float bounceFloor=1.-smoothstep(-.49,-.25,scene.y);
   vec2 spot=(scene-vec2(-.16,.19))*vec2(2.05,1.21);
   vec3 wall=mix(vec3(.752,.759,.75),vec3(.977,.966,.938),exp(-dot(spot,spot)));
   wall+=vec3(.081,.078,.069)*bounceFloor;
   vec2 spill=vec2(scene.x-.183+.11*scene.y,scene.y-.015)*vec2(4.28,1.94);
   wall-=vec3(.075,.073,.064)*exp(-dot(spill,spill));
   wall+=.029*smoothstep(.09,.42,scene.x-.57*scene.y);
   vec2 ground=scene-vec2(0.,-.5*ct);
   vec2 pool=(ground-vec2(.135,.018))*vec2(3.5,14.);
   float shade=.076*exp(-dot(pool,pool))+.071*exp(-dot(ground*vec2(3.86,15.),ground*vec2(3.86,15.)));
   for(int i=0;i<2;i++){
     vec2 foot=i==0?vec2(-.060,-.006):vec2(.044,.093);
     if(parallelFeet)foot=vec2(i==0?-.054:.054,.008);
     float swivel=camera.x+(parallelFeet?0.:(i==0?-.175:.23));
     for(int mark=-2;mark<=2;mark++){
       float along=float(mark)*.028;
       float z=cr*foot.y-sr*foot.x+cos(swivel)*along;
       float d=1.-lens*(ct*z-.5*st);
       vec2 projected=vec2(cr*foot.x+sr*foot.y+sin(swivel)*along,-.5*ct-st*z-camera.z)/d;
       vec2 delta=scene-vec2(0.,camera.z)-projected;
       vec2 reach=vec2(.039,.007+.013*abs(st+.5*lens));
       vec2 edgeShadow=delta/reach;
       shade+=.185*exp(-dot(edgeShadow,edgeShadow));
       vec2 floorShade=(delta-vec2(.028,.007))*vec2(10.8,42.);
       shade+=.027*exp(-dot(floorShade,floorShade));
     }
   }
   gl_FragColor=vec4(wall-min(.61,shade)*vec3(1.,.99,.94),1.);
   return;
 }
 if(pass>0){
   if(kind==2&&hairAlpha(texture2D(cloth,uv.xy),uv,loom)<.46)discard;
   float depth=gl_FragCoord.z*255.;
   gl_FragColor=vec4(floor(depth)/255.,fract(depth),kind==1?.5:kind==2?.17:.28,1.);
   return;
 }
 vec3 N=normalize(n+vec3(.00001));
 if(!gl_FrontFacing) N=-N;
 vec3 light=normalize(keyLight);
 vec3 softbox=normalize(vec3(-.42,.5,.94));
 float fill=clamp(.25+.75*dot(N,softbox),0.,1.);
 float diffuse=max(dot(N,light),0.);
 float glint=pow(max(dot(N,normalize(light+vec3(0.,0.,1.))),0.),32.);
 float rim=pow(1.-abs(N.z),2.7);
 float bounce=max(0.,dot(N,normalize(vec3(.86,-.1,.39))));
 float edge=pow(max(dot(N,normalize(vec3(.85,.54,-.21))),0.),3.);
 vec4 img=texture2D(cloth,uv.xy);
 vec3 albedo=mix(base,img.rgb,uv.z*smoothstep(.34,.92,img.a));
 if(kind==2 || kind==4) {
   if(kind==2?hairAlpha(img,uv,loom)<.39:img.a<.02)discard;
   albedo=mix(vec3(.085,.06,.045),img.rgb*vec3(.73,.701,.658),.75);
   if(kind==4)albedo=vec3(.171,.099,.067);
 }
 vec3 ambient=vec3(.514,.52,.54)+.059*N.y+.102*bounce+.197*fill;
 vec3 lit=albedo*uv.w*(ambient+vec3(.337,.33,.314)*diffuse)+vec3(.091,.08,.066)*edge;
 ${portraitLight} else if(textile>0){
   lit=dressLight(N,light,textile<=2?base:albedo,edge,rim,bounce);
 }else if(kind==7){
   vec3 panel=normalize(vec3(-.61,.69,.51));
   vec3 reflected=reflect(vec3(0.,0.,-1.),N);
   float sky=.5+.5*dot(N,panel);
   float sideLight=max(0.,dot(N,normalize(vec3(.78,.29,-.48))));
   float wide=pow(max(0.,dot(reflected,panel)),5.);
   float strip=pow(max(0.,dot(reflected,normalize(vec3(.86,.36,-.27)))),8.);
   lit=vec3(.472,.498,.536)+vec3(.312,.311,.303)*sky*sky+.066*fill+.071*sideLight;
   lit+=(.119*wide+.078*strip+.042*rim)*vec3(1.,.99,.97);
 }else if(kind==8){
   float grain=fract(sin(dot(floor(loom*1450.),vec3(12.98,78.23,37.72)))*43758.54);
   lit=lit*(.995+.036*(grain-.5))+.022*rim+.012*glint;
 }else if(kind==5||kind==9){
   float grazing=pow(1.-abs(N.z),4.);
   float reflection=pow(max(dot(N,normalize(light+vec3(0.,0.,1.))),0.),82.);
   lit+=.06*glint+.148*reflection+.085*grazing;
 }
 if(contacts && kind!=3 && kind!=4){
   float ao=contact(N);
   lit*=1.-ao*(kind==7?.51:1.)*(kind==1?vec3(.37,.42,.43):vec3(.84,.82,.78));
 }
 if(shadows&&kind!=3&&kind!=4) {
    float ct=cos(camera.y),st=sin(camera.y);
    vec3 worldN=vec3(N.x,N.y*ct+N.z*st,N.z*ct-N.y*st);
    float softSkin=(kind==1||kind==7)?smoothstep(.29,.328,loom.y)*(1.-smoothstep(.359,.403,loom.y)):0.;
    float shade=softShadow(lightSpace*.5+.5,worldN,fineShadow,softSkin);
    if(kind==7) shade*=.4;
    vec3 absorption=kind==1?vec3(.163,.208,.232):vec3(.307,.299,.279);
    lit*=1.-shade*absorption*(.32+.68*diffuse);
 }
 float leftLight=clamp(.5-1.9*(gl_FragCoord.x*pixel.x*2.-1.)/scale.x,0.,1.);
 float card=pow(max(dot(N,normalize(vec3(.97,.34,-.085))),0.),3.);
 vec3 softFill=mix(vec3(.911,.932,.962),vec3(1.044,1.024,1.012),leftLight);
 lit=lit*softFill+vec3(.107,.105,.097)*card*(textile>0?.36:(kind==1?.55:(kind==2?.76:1.)));
 vec3 high=max(vec3(0.),lit-.837);
 lit-=high*high/(high+.176);
 float alpha=kind==4?smoothstep(.008,.47,img.a)*.33:1.;
 if(pass==-1){
   if(kind==9)alpha=249./255.;
   if(kind==5||kind==8)alpha=252./255.;
 }
 gl_FragColor=vec4(lit,alpha);
}`

// 静态网格只在换装或修改体型时上传。拖动时仅更新相机与缩放。
export function studio(gl: GL) {
  const program = gl.createProgram()!
  for (const [kind, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) || '无法编译着色器')
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) || '无法启动三维试穿')
  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  const u = (s: string) => gl.getUniformLocation(program, s)
  const camera = u('camera'),
    scale = u('scale'),
    backdrop = u('backdrop')
  const attrs = ['position', 'normal', 'tone', 'pattern'].map((s) =>
    gl.getAttribLocation(program, s),
  )
  const grain = gl.createTexture()
  const tile = skinGrain()
  gl.activeTexture(gl.TEXTURE4)
  gl.bindTexture(gl.TEXTURE_2D, grain)
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    tile.width,
    tile.height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    tile.data,
  )
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.uniform1i(u('skinDetail'), 4)
  gl.activeTexture(gl.TEXTURE0)
  gl.uniform1i(u('cloth'), 0)
  const stitch = gl.getAttribLocation(program, 'stitch')
  const textile = u('textile')
  const sample = gl.createTexture()
  gl.uniform1i(u('swatches'), 3)
  let current: Raster | undefined
  const fallback = { width: 1, height: 1, data: new Uint8Array([128, 128, 163, 255]) }
  function fabric(pic: Raster = fallback) {
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, sample)
    if (current !== pic) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        pic.width,
        pic.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pic.data,
      )
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      current = pic
    }
    gl.activeTexture(gl.TEXTURE0)
  }
  const parallelFeet = u('parallelFeet')
  const kind = u('kind')
  const kinds = ['cloth', 'skin', 'hair', 'eyes', 'brows', 'leather', 'wool', 'clay']
  function upload(input: Mesh, shape?: Figure, coat = false, bag = false, skirt = false) {
    const mesh = refineSurface(stand(knitRelief(input), shape, coat, bag, skirt))
    const mode = mesh.clothUV ? fabricMode(mesh.garment) : 0
    const weave = mesh.clothUV ? gl.createBuffer() : undefined
    if (weave && mesh.clothUV) {
      gl.bindBuffer(gl.ARRAY_BUFFER, weave)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.clothUV, gl.STATIC_DRAW)
    }
    const item = mesh.garment
    const material = mesh.slot === '包袋' ? 9
      : item?.slot === '鞋履' && patternOf(item) === '运动鞋' ? 8
      : kinds.indexOf(mesh.material || 'cloth')
    const vb = gl.createBuffer(),
      ib = gl.createBuffer(),
      tex = gl.createTexture()
    gl.bindBuffer(gl.ARRAY_BUFFER, vb)
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const pic = mesh.texture ?? { width: 1, height: 1, data: new Uint8Array(4) }
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      pic.width,
      pic.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pic.data,
    )
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE)
    if (mesh.material === 'brows' || mesh.material === 'hair') {
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    return {
      pile: woolCloud(mesh),
      draw(texture?: ReturnType<typeof renderTarget>) {
        gl.uniform1i(kind, material)
        gl.uniform1i(textile, mode)
        gl.bindBuffer(gl.ARRAY_BUFFER, vb)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
        if (texture) texture.bind(gl.TEXTURE0)
        else gl.bindTexture(gl.TEXTURE_2D, tex)
        attrs.forEach((a, i) => {
          gl.enableVertexAttribArray(a)
          gl.vertexAttribPointer(a, i === 3 ? 4 : 3, gl.FLOAT, false, vertexFloats * 4, i * 12)
        })
        gl.enableVertexAttribArray(stitch)
        if (weave) gl.bindBuffer(gl.ARRAY_BUFFER, weave)
        gl.vertexAttribPointer(stitch, 3, gl.FLOAT, false, weave ? 12 : vertexFloats * 4, 0)
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0)
      },
      release() {
        if (weave) gl.deleteBuffer(weave)
        gl.deleteBuffer(vb)
        gl.deleteBuffer(ib)
        gl.deleteTexture(tex)
      },
    }
  }
  const plane = new Float32Array(4 * vertexFloats)
  for (let i = 0; i < 4; i++) plane.set([i % 2 ? 1 : -1, i > 1 ? 1 : -1], i * vertexFloats)
  const room = upload({
    slot: '背景',
    vertices: plane,
    indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
  })
  const lamp = renderTarget(gl, lightSize, lightSize)
  const pass = u('pass'),
    shadows = u('shadows'),
    fineShadow = u('fineShadow'),
    depth = u('lightDepth'),
    phase = u('phase'),
    subpixel = u('subpixel'),
    contacts = u('contacts'),
    viewDepth = u('viewDepth'),
    pixel = u('pixel')
  let accumulation: ReturnType<typeof renderTarget>
  let high: ReturnType<typeof renderTarget>, screen: ReturnType<typeof renderTarget>
  let width = 0,
    height = 0
  let previous: Mesh[] | undefined
  let lastYaw = NaN,
    hadFiberShadow = false,
    withSkirt = false
  let withCoat = false,
    carrying = false
  const layers = new Map<string, ReturnType<typeof hairCloud>>()
  const fibers = splatLayer(gl, studioLens)
  let merged: ReturnType<typeof combineClouds>,
    lastHair: ReturnType<typeof combineClouds>,
    lastWool: ReturnType<typeof combineClouds>
  const loaded = new Map<Mesh, ReturnType<typeof upload>>()
  return {
    render(
      meshes: Mesh[],
      yaw: number,
      tilt: number,
      zoom: number,
      focus: number,
      shape: Figure,
      settled: boolean,
      weave?: Raster,
      guide: GuideTarget | false = false,
      sampleIndex = 0,
    ) {
      gl.useProgram(program)
      fabric(weave)
      const bag = meshes.some((m) => m.slot === '包袋')
      const skirt = meshes.some((m) => m.skirt && m.slot !== '外套')
      const coat = meshes.some((m) => m.slot === '外套')
      for (const [mesh, resource] of loaded)
        if (
          !meshes.includes(mesh) ||
          ((coat !== withCoat || bag !== carrying || skirt !== withSkirt) &&
            (mesh.armWeights || mesh.sleeveOffset !== undefined || mesh.slot === '包袋'))
        ) {
          resource.release()
          loaded.delete(mesh)
        }
      for (const mesh of meshes)
        if (!loaded.has(mesh)) loaded.set(mesh, upload(mesh, shape, coat, bag, skirt))
      carrying = bag
      withCoat = coat
      withSkirt = skirt
      const w = guide === 'head' ? 512 : guide ? 640 : gl.drawingBufferWidth,
        h = guide === 'head' ? 512 : guide ? 960 : gl.drawingBufferHeight
      const s = Math.min(h * 0.88, w * 1.47) * zoom
      if (!w || !h) return
      const samples = sampling(w, h)
      if (!guide && (w !== width || h !== height)) {
        high?.release()
        screen?.release()
        width = w
        height = h
        accumulation?.release()
        const supported = w * h <= 2600000
        high = supported ? renderTarget(gl, w * samples.zoom, h * samples.zoom) : undefined
        accumulation = high ? renderTarget(gl, w, h) : undefined
        screen = renderTarget(gl, samples.width, samples.height, false)
      }
      const offset =
        high && accumulation && screen && !guide && sampleIndex > 0
          ? pixelOffsets[sampleIndex - 1]
          : undefined
      gl.uniform2f(subpixel, offset ? (2 * offset[0]) / w : 0, offset ? (2 * offset[1]) / h : 0)
      gl.uniform1f(phase, sampleIndex)
      gl.uniform2f(scale, (2 * s) / w, (2 * s) / h)
      gl.uniform3f(camera, yaw, tilt, focus)
      gl.uniform1i(parallelFeet, meshes.some((m) => m.rest) ? 1 : 0)
      gl.uniform1i(backdrop, 0)
      // 深度预绘期间所有采样器只读取材质，避免同一张贴图同时读写。
      gl.uniform1i(depth, 0)
      gl.uniform1i(viewDepth, 0)
      const solids = () => {
        for (const m of meshes)
          if (m.material !== 'brows' && m.material !== 'eyes') loaded.get(m)!.draw()
      }
      const hair = meshes.find((m) => m.material === 'hair')
      const short = hair?.shortHair === true
      const styleKey = `${short}:${hair?.hairStyle ?? '原发型'}`
      if (hair && !layers.has(styleKey)) {
        layers.set(styleKey, poseHair(hairCloud(short, hair.hairStyle)))
      }
      const cloud = hair && layers.get(styleKey)
      // 静止近景将针织纤维和发丝一起深度排序，拖动时只画发丝。绒面不用独立阴影图。
      const top = meshes.find((m) => m.slot === '上衣')
      const wool = top && settled && zoom > 1.35 ? loaded.get(top)?.pile : undefined
      if (wool && (wool !== lastWool || cloud !== lastHair)) {
        merged = combineClouds(cloud, wool)
        lastWool = wool
        lastHair = cloud
      } else if (!wool && (zoom <= 1.35 || !top || !loaded.get(top)?.pile)) {
        lastWool = lastHair = merged = undefined
      }
      const detail = wool ? merged : cloud
      // 俯仰、缩放和平移沿用上一张投影。转台转动时只画发网，停稳后补入细发。
      const castFibers = settled && !!cloud
      if (lamp && (previous !== meshes || lastYaw !== yaw || (castFibers && !hadFiberShadow))) {
        gl.uniform1i(pass, 1)
        lamp.paint(() => {
          solids()
          if (cloud && castFibers) {
            fibers.draw(cloud, lampYaw + yaw, lampPitch, lightSize, 0, 1, lightScale)
            gl.useProgram(program)
          }
        })
        previous = meshes
        lastYaw = yaw
        hadFiberShadow = castFibers
      }
      const target = settled && !guide ? high : undefined
      const k = target ? samples.zoom : 1
      if (screen && settled && !guide) {
        gl.uniform1i(pass, 2)
        screen.paint(solids)
        screen.bind(gl.TEXTURE2)
        gl.uniform1i(viewDepth, 2)
      }
      if (lamp) {
        lamp.bind(gl.TEXTURE1)
        gl.uniform1i(depth, 1)
      }
      gl.uniform1i(contacts, screen && settled && !guide ? 1 : 0)
      // 引导图与静止预览共用精细软影，独立于接触阴影缓冲能否分配。
      gl.uniform1i(fineShadow, settled ? 1 : 0)
      gl.uniform1i(shadows, lamp ? 1 : 0)
      gl.uniform2f(pixel, 1 / (w * k), 1 / (h * k))
      gl.uniform1i(pass, 0)
      const drawScene = () => {
        gl.uniform1i(backdrop, 1)
        room.draw()
        gl.uniform1i(backdrop, 0)
        for (const mesh of meshes) if (mesh.material !== 'brows') loaded.get(mesh)!.draw()
        gl.enable(gl.BLEND)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        gl.depthMask(false)
        for (const mesh of meshes) if (mesh.material === 'brows') loaded.get(mesh)!.draw()
        if (detail) fibers.draw(detail, yaw, tilt, s, focus, k, undefined, w, h)
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
      // 按当前镜头绘制本机推理用的参考图。独立的缓冲区不含界面，也不会改变屏幕取景。
      if (guide) {
        const frame = renderTarget(gl, w, h, false)
        if (!frame) throw Error('无法创建视角参考图')
        // 引导图的宽高比与屏幕不同，单独绘制视空间深度，避免误用上一个机位。
        let guideDepth: ReturnType<typeof renderTarget>
        try {
          guideDepth = renderTarget(gl, w, h, false)
          if (guideDepth) {
            gl.uniform1i(pass, 2)
            guideDepth.paint(solids)
            guideDepth.bind(gl.TEXTURE2)
            gl.uniform1i(viewDepth, 2)
            gl.uniform1i(contacts, 1)
            gl.uniform1i(pass, 0)
          }
          const rgba = new Uint8Array(w * h * 4)
          frame.paint(() => {
            gl.uniform1i(pass, -1)
            drawScene()
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
          })
          return { width: w, height: h, rgba }
        } finally {
          guideDepth?.release()
          frame.release()
          gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
        }
      }
      gl.viewport(0, 0, w, h)
      gl.clearColor(0.88, 0.9, 0.86, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      if (target && screen) {
        target.paint(drawScene)
        gl.useProgram(program)
        gl.uniform1i(backdrop, 1)
        gl.uniform2f(pixel, 1 / w, 1 / h)
        if (accumulation && sampleIndex > 0) {
          // 每次累积 1/n 权重。换衣、转动或缩放后的首帧必须清空上一机位。
          gl.uniform1i(pass, 4)
          accumulation.paint(() => {
            gl.enable(gl.BLEND)
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
            room.draw(target)
            gl.disable(gl.BLEND)
          }, sampleIndex > 1)
        }
        gl.viewport(0, 0, w, h)
        gl.uniform1i(pass, 3)
        room.draw(sampleIndex > 0 && accumulation ? accumulation : target)
      } else drawScene()
      gl.endFrameEXP()
    },
    canCapture() {
      return !!(screen && accumulation && high)
    },
    // 在显存中保留当前累积帧。导出时用相同的深度图与色调处理，不读取页面或重新摆姿。
    snapshot() {
      if (!screen || !accumulation || !width || !height) return
      const frame = renderTarget(gl, width, height, false)
      if (!frame) return
      const source = accumulation
      try {
        gl.useProgram(program)
        gl.uniform1i(pass, 3)
        gl.uniform1i(backdrop, 1)
        gl.uniform2f(pixel, 1 / width, 1 / height)
        screen.bind(gl.TEXTURE2)
        gl.uniform1i(viewDepth, 2)
        const rgba = new Uint8Array(width * height * 4)
        frame.paint(() => {
          room.draw(source)
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        })
        return { width, height, rgba }
      } finally {
        frame.release()
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      }
    },
    dispose() {
      for (const resource of loaded.values()) resource.release()
      loaded.clear()
      lamp?.release()
      high?.release()
      accumulation?.release()
      screen?.release()
      fibers.dispose()
      room.release()
      gl.deleteTexture(grain)
      gl.deleteTexture(sample)
      gl.deleteProgram(program)
    },
  }
}
