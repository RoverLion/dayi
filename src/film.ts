// 网格的投影偏移以最终画布的像素为单位。四次采样的质心为零，不平移模型。
export const pixelOffsets = [
  [0.125, 0.375],
  [-0.375, 0.125],
  [-0.125, -0.375],
  [0.375, -0.125],
] as const

// 深度预绘的蓝通道区分皮肤、服装和背景。只在同一表面内扩散，保护领缘与发际线。
export const finishLight = `
vec3 resolvePhoto(vec2 uvScreen) {
  vec3 src=texture2D(cloth,uvScreen).rgb;
  vec3 mask=texture2D(viewDepth,uvScreen).rgb;
  float z=mask.x+mask.y/255.;
  float skin=1.-smoothstep(.01,.09,abs(mask.z-.5));
  vec3 nearLight=vec3(0.);
  vec3 wideLight=vec3(0.);
  float nearCount=.0,wideCount=.0;
  vec2 spoke=vec2(.8988,.4384);
  for(int i=0;i<12;i++){
    bool farSample=i>=6;
    vec2 at=uvScreen+pixel*spoke*(farSample?3.75:1.12);
    vec3 tap=texture2D(cloth,at).rgb;
    vec3 tag=texture2D(viewDepth,at).rgb;
    float gap=abs(z-tag.x-tag.y/255.);
    float onSurface=(1.-smoothstep(.004,.023,gap))*(1.-smoothstep(.02,.13,abs(tag.z-mask.z)));
    onSurface*=1.-smoothstep(.16,.52,length(tap-src));
    if(farSample){ wideLight+=tap*onSurface;wideCount+=onSurface; }
    else { nearLight+=tap*onSurface;nearCount+=onSurface; }
    spoke=mat2(.5,.8660254,-.8660254,.5)*spoke;
    if(i==5)spoke=vec2(.66,.7513);
  }
  vec3 local=(nearLight+src)/(nearCount+1.);
  vec3 broad=(wideLight+src)/(wideCount+1.);
  vec3 detail=clamp(src-local,vec3(-.08),vec3(.08));
  vec3 c=src + detail*mix(.34,.12,skin)+.102*clamp(local-broad,vec3(-.085),vec3(.085));
  c+=skin*((broad-src)*vec3(.175,.071,.054)+(local-src)*.085);
  float luma=dot(c,vec3(.2126,.7152,.0722));
  float contrast=(luma-.43)*(.128-.138*smoothstep(.69,.94,luma));
  c+=contrast*smoothstep(.0,.24,luma)+.013*(1.-smoothstep(.07,.4,luma));
  c+=skin*vec3(.017,.004,-.002);
  vec3 shoulder=max(c-.86,0.);
  c-=shoulder*shoulder/(shoulder+.19);
  return clamp(c,0.,1.);
}
`
