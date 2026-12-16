// 灯光相对转台固定。模型先绕竖轴旋转，俯仰只改变观察角度。
// 灯位用同一组参数生成网格着色器与高斯投影，避免头发的影子与身体分离。
const key = [-0.76, 0.86, 0.94] as const
export const lampYaw = Math.atan2(-key[0], key[2])
export const lampPitch = Math.atan2(key[1], Math.hypot(key[0], key[2]))
export const lampScale = [3.08, 1.89, 1.68] as const
export const lampSize = 1024
const frame = `
const vec3 ray=normalize(vec3(${key.join(',')}));
const vec3 horiz=normalize(vec3(ray.z,0.,-ray.x));
const vec3 vert=cross(ray,horiz);
const vec3 lampScale=vec3(${lampScale.join(',')});
vec3 projectLight(vec3 p) {
  return vec3(dot(horiz,p),dot(vert,p),-dot(ray,p))*lampScale;
}
`
export const lampSpace = frame

// 用接收面法线估计深度斜率。扣子、头发接近衣面时保留细影，远离衣面时扩大半影。
// 转动过程中简化采样，柔光的方向和阴影位置保持一致。
export const penumbra = `
${frame}
float separation(vec3 uvw,vec2 slope,vec2 delta){
  vec2 packedDepth=texture2D(lightDepth,uvw.xy+delta).rg;
  float distanceToLamp=packedDepth.x+packedDepth.y/255.;
  return uvw.z+dot(delta,slope)-distanceToLamp;
}
float softShadow(vec3 pos,vec3 N,bool fine,float softSkin) {
  float cosLight=dot(N,ray);
  vec2 gradient=vec2(dot(N,horiz),dot(N,vert))*lampScale.z/(lampScale.xy*max(.37,cosLight));
  float start=.00042+.00058*(1.-max(0.,cosLight));
  float end=start+.00148;
  float shade=0.;
  if(!fine){
    for(int i=0;i<7;i++){
      float a=float(i)*2.4;
      vec2 v=vec2(cos(a),sin(a))*sqrt(.1+float(i))*(.0016+.003*softSkin);
      shade+=smoothstep(start,end,separation(pos,gradient,v));
    }
    return shade/7.;
  }
  float sum=0.,weight=0.;
  for(int i=0;i<7;i++) {
    float a=2.4*float(i)+phase*1.31;
    vec2 v=vec2(cos(a),sin(a))*sqrt(float(i))*.0032;
    float gap=separation(pos,gradient,v);
    float blocker=smoothstep(start,end,gap);
    sum+=clamp(gap,0.,.086)*blocker;
    weight+=blocker;
  }
  float radius=.00161+mix(min(.016,sum/max(1.,weight)*.34),.014,softSkin);
  vec2 spoke=vec2(cos(phase*.474),sin(phase*.474));
  for(int i=0;i<16;i++) {
    vec2 delta=spoke*sqrt((float(i)+.3)/16.)*radius*lampScale.xy*.77;
    float bias=length(delta)*.19;
    shade+=smoothstep(start+bias,end+bias,separation(pos,gradient,delta));
    spoke=mat2(-.737369,.67549,-.67549,-.737369)*spoke;
  }
  return shade/16.;
}
`
