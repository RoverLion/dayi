import type { ExpoWebGLRenderingContext as GL } from 'expo-gl'
import { project, type Cloud } from './splats.ts'
// 试衣间的网格和高斯共享深度缓冲。高斯从远到近混合，不覆盖不透明表面已写入的深度。
export function splatLayer(gl: GL, lens = 0) {
  const vs = `precision highp float;
 attribute vec2 pos;
 attribute float depth;
 attribute vec3 cov;
 attribute vec4 rgba;
 uniform vec3 scale;
 uniform vec2 density;
 varying vec4 color;
 varying vec3 inverseCov;
 void main(){
  gl_Position=vec4(pos*scale.xy,-depth*scale.z,1.);
  vec3 orig=cov*density.xxy*density.xyy;
  vec3 m=orig+vec3(.21,0.,.21);
  float size=clamp(6.*sqrt(max(m.x,m.z)),2.,240.);
  gl_PointSize=size;
  inverseCov=vec3(m.z,-2.*m.y,m.x)*size*size/max(.001,m.x*m.z-m.y*m.y);
  color=rgba; color.a*=sqrt(clamp((orig.x*orig.z-orig.y*orig.y)/max(.000001,m.x*m.z-m.y*m.y),.015,1.));
 }`
  const fs = `precision highp float;
 uniform bool shadowOnly;
 varying vec4 color; varying vec3 inverseCov;
 void main(){
  vec2 v=(gl_PointCoord-.5)*vec2(1.,-1.);
  float q=dot(inverseCov,vec3(v.x*v.x,v.x*v.y,v.y*v.y));
  float alpha=color.a*exp(-.5*q);
  if(shadowOnly) {
    if(alpha<.165)discard;
    float d=gl_FragCoord.z*255.;
    gl_FragColor=vec4(floor(d)/255.,fract(d),0.,1.);
  }else gl_FragColor=vec4(color.rgb,alpha);
 }`
  const prg = gl.createProgram()!
  for (const [t, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const sh = gl.createShader(t)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(sh) || '高斯着色器失败')
    gl.attachShader(prg, sh)
    gl.deleteShader(sh)
  }
  gl.linkProgram(prg)
  if (!gl.getProgramParameter(prg, gl.LINK_STATUS)) throw Error('设备不支持当前渲染器')
  gl.useProgram(prg)
  const buf = gl.createBuffer()

  const location = gl.getUniformLocation(prg, 'scale')
  const density = gl.getUniformLocation(prg, 'density')
  const shadowOnly = gl.getUniformLocation(prg, 'shadowOnly')
  const attrs = ['pos', 'cov', 'rgba', 'depth'].map((n) => gl.getAttribLocation(prg, n))
  let last: Cloud | undefined,
    light = false,
    center = NaN,
    angle = NaN,
    tilt = NaN
  return {
    draw(
      cloud: Cloud,
      yaw: number,
      pitch: number,
      pixels: number,
      offset: number,
      samples = 1,
      shadow?: readonly [number, number, number],
      // 离屏取景使用独立的画幅，不能拿屏幕宽高投影发丝。
      frameWidth = gl.drawingBufferWidth,
      frameHeight = gl.drawingBufferHeight,
    ) {
      gl.useProgram(prg)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      for (const [k, len, start] of [
        [0, 2, 0],
        [1, 3, 8],
        [2, 4, 20],
        [3, 1, 36],
      ]) {
        gl.vertexAttribPointer(attrs[k], len, gl.FLOAT, false, 40, start)
        gl.enableVertexAttribArray(attrs[k])
      }
      if (
        last !== cloud ||
        angle !== yaw ||
        pitch !== tilt ||
        offset !== center ||
        !!shadow !== light
      ) {
        light = !!shadow
        gl.bufferData(
          gl.ARRAY_BUFFER,
          project(cloud, yaw, pitch, true, light ? 0 : lens, offset),
          gl.DYNAMIC_DRAW,
        )
        center = offset
        angle = yaw
        tilt = pitch
        last = cloud
      }
      gl.uniform1i(shadowOnly, light ? 1 : 0)
      if (shadow) {
        gl.uniform3f(location, ...shadow)
        gl.uniform2f(density, pixels * shadow[0] * 0.5, pixels * shadow[1] * 0.5)
      } else {
        gl.uniform3f(location, (2 * pixels) / frameWidth, (2 * pixels) / frameHeight, 1)
        gl.uniform2f(density, pixels * samples, pixels * samples)
      }
      gl.drawArrays(gl.POINTS, 0, cloud.count)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteProgram(prg)
    },
  }
}
