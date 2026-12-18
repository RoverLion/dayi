// 共同灯位下独立计算皮肤、头发、角膜。面部纹理自带柔光，只补足三维明暗和高光，减少眼窝双重阴影。
// 角膜的 uv.z 区分左右眼，两眼朝镜头轻微会聚。灯光仍按同向角膜坐标反射。
// 下颌遮蔽与颈窝在局部坐标系中按像素过渡，稀疏三角面不承担整段明暗。
// 皮肤沿三个方向投影同一块细纹，权重按模型空间法线分配。脸、颈、锁骨和手臂共用材质。
// 由 loom 取摆姿后的三维坐标，转台只改变受光，避免皮肤纹理贴在屏幕上。
// 细小反光随皮肤纹理运动，在颧骨和眼下留出不同的粗糙度。
// 颈侧肌腱沿耳下向胸骨回收，阴影在锁骨处展开。
// 沿后脑、耳上和鬓角的等角线梳理短发，避开发网两侧的贴图接缝。
// 额发从发缝向两边梳理，沿弧线生成细丝，减少前额发片之间的反光断层。
// 主灯和反光板在角膜上留下大小不同的倒影，泪线高光沿下眼睑逐渐消失。
export const portraitLight = `
if(kind==1){
  vec2 offset=vec2(.00073,.0011);
  vec3 local=.25*(texture2D(cloth,uv.xy+offset).rgb+texture2D(cloth,uv.xy-offset).rgb+
    texture2D(cloth,uv.xy+vec2(offset.x,-offset.y)).rgb+texture2D(cloth,uv.xy+vec2(-offset.x,offset.y)).rgb);
  vec3 skin=img.rgb-.36*clamp(img.rgb-local,vec3(-.044),vec3(.044));
  float cheek=abs(uv.x-(uv.x<.5?.25456:.75195));
  float face=smoothstep(.0,1.,uv.z)*mix(1.,smoothstep(.018,.11,skin.r-skin.b),smoothstep(.14,.18,cheek));
  float masculine=step(.5,uv.x);
  vec2 brow=vec2((cheek-.078)*16.,(uv.y-.359+.019*masculine)*37.);
  float browLine=exp(-dot(brow,brow));
  skin*=1.+browLine*mix(-.042,.034,masculine);
  skin+=vec3(.03,.025,.024)*browLine*masculine*(1.-smoothstep(.17,.49,skin.g));
  vec2 lipCenter=vec2(cheek*13.,(uv.y-.7)*16.);
  float beard=masculine*smoothstep(.572,.772,uv.y)*smoothstep(.63,1.31,dot(lipCenter,lipCenter));
  vec2 cell=floor(uv.xy*vec2(906.,604.));
  float pores=fract(52.982*fract(dot(cell,vec2(.06711056,.00583715))))-.5;
  vec2 grain=floor(uv.xy*vec2(389.,262.));
  float variation=fract(31.51*fract(dot(grain,vec2(.0823,.1271))))-.5;
  float stubble=beard*smoothstep(.21,.49,pores)*(.6+.8*variation);
  vec2 lidUV=vec2((cheek-.082)*24.,(uv.y-.433+.029*masculine)*33.);
  float lowerRim=lidUV.y-.84+.37*lidUV.x*lidUV.x;
  float lidFade=1.-smoothstep(.65,1.16,abs(lidUV.x));
  float lidWater=lidFade*exp(-28.*lowerRim*lowerRim);
  float socket=lidFade*exp(-2.1*(lowerRim-.56)*(lowerRim-.56));
  // 面部图集已有毛孔，避免与下方三平面细纹叠成规则的斑点。
  skin*=1.+.003*pores+.004*variation-.024*stubble;
  skin*=1.-vec3(.012,.025,.024)*socket;
  skin+=vec3(.042,.036,.035)*lidWater;
  skin*=vec3(1.005,1.014,1.013)-vec3(.028,.016,.008)*beard;
  vec2 blushCoord=vec2((cheek-.102)*15.,(uv.y-.542)*11.);
  float blush=exp(-dot(blushCoord,blushCoord))*(1.-.6*masculine);
  vec2 noseCoord=vec2(cheek*29.,(uv.y-.59)*21.);
  float nose=exp(-dot(noseCoord,noseCoord));
  skin*=vec3(1.)+vec3(.019,-.008,-.002)*blush+vec3(.012,-.004,-.003)*nose;
  vec2 lipUV=vec2(cheek*13.8,(uv.y-.702+.009*masculine)*16.7);
  float lipMask=1.-smoothstep(.55,1.17,dot(lipUV,lipUV));
  float lips=smoothstep(.188,.336,skin.r-skin.g)*lipMask;
  vec3 lipTone=vec3(dot(skin,vec3(.39,.49,.12)))+vec3(.09,.003,-.033);
  skin=mix(skin,lipTone,lips*mix(.185,.29,masculine));
  float lipLine=(uv.y-.703+.008*masculine+cheek*cheek*3.72)*162.;
  float lowerLip=exp(-.5*(lipLine-3.4)*(lipLine-3.4))*lips;
  skin+=vec3(.029,.017,.015)*lipMask*(1.-smoothstep(.075,.29,skin.g));
  vec3 ground=base;
  float arm=smoothstep(.092,.117,abs(loom.x))*(1.-face);
  float neck=(1.-smoothstep(.030,.048,abs(loom.x)))*smoothstep(.298,.332,loom.y)*(1.-smoothstep(.367,.38,loom.y));
  float underJaw=smoothstep(-.036,.012,loom.z)*(1.-smoothstep(.024,.051,loom.z))*neck;
  float occlusion=underJaw*exp(-pow(abs((loom.y-.357)/.017),2.));
  vec2 pit=vec2((loom.x+.007)*82.,(loom.y-.316)*83.);
  ground*=1.-occlusion*vec3(.12,.164,.18)-.062*neck*exp(-dot(pit,pit));
  float elbow=arm*exp(-pow(abs((loom.y-.121-.18*(abs(loom.x)-.13))/.014),2.));
  ground*=1.-vec3(.008,.039,.037)*elbow;
  float cp=cos(camera.y),sp=sin(camera.y),cy=cos(camera.x),sy=sin(camera.x);
  float nz=N.z*cp-N.y*sp;
  vec3 normalLocal=vec3(N.x*cy-nz*sy,N.y*cp+N.z*sp,N.x*sy+nz*cy);
  vec3 w=normalLocal*normalLocal;
  w*=w;
  w/=max(dot(w,vec3(1.)),.0001);
  vec3 tile=loom*10.6;
  vec3 detail=w.x*texture2D(skinDetail,tile.zy).rgb+
              w.y*texture2D(skinDetail,tile.xz+vec2(.34,.71)).rgb+
              w.z*texture2D(skinDetail,tile.xy+vec2(.12,.43)).rgb-.5;
  detail/=max(.65,length(w));
  float lateral=abs(loom.x+.007);
  float band=lateral-.009-.38*(loom.y-.317);
  float throat=smoothstep(-.014,.009,loom.z)*neck;
  float tendon=exp(-pow(abs(band/.0055),2.))-.93*exp(-pow(abs((band-.008)/.006),2.));
  float chest=smoothstep(-.009,.012,loom.z)*(1.-smoothstep(.046,.072,lateral));
  float clavicle=loom.y+.058*loom.x-.297-.25*lateral+.003*sin(98.*lateral);
  float contour=exp(-pow(abs(clavicle/.0048),2.));
  float hollow=exp(-pow(abs((clavicle-.008)/.007),2.));
  float fall=exp(-pow(abs((clavicle+.006)/.006),2.));
  float ridge=chest*smoothstep(.002,.012,lateral);
  ground*=1.+throat*.039*tendon+ridge*(.049*contour-.052*hollow-.026*fall);
  float side=smoothstep(.089,.153,cheek)*smoothstep(.45,.62,uv.y);
  skin*=1.+.035*side;
  vec3 tint=mix(ground,skin*1.025,face);
  float relief=(.042*detail.r+.014*detail.g)*mix(1.,.52,face);
  tint*=1.+relief+vec3(.011,-.012,-.021)*detail.b;
  vec3 scatter=vec3(.57,.34,.23);
  float ndl=dot(N,light);
  vec3 wrap=max(vec3(0.),(ndl+scatter)/(1.+scatter));
  vec3 ambience=vec3(.431,.439,.458)+.18*fill+.054*N.y+.097*bounce;
  vec3 direct=wrap*vec3(.422,.419,.409);
  vec3 beauty=.951*(ambience+direct)+vec3(.092,.093,.091);
  // 正面大面积柔光补足眼窝、下颌和颈部，避免图集原有阴影与网格阴影叠加。
  float portraitFill=smoothstep(.28,.38,loom.y)*(.55+.45*max(0.,N.z));
  vec3 reflector=vec3(1.035,1.06,1.074);
  beauty+=portraitFill*(vec3(.018,.029,.034)+.32*max(vec3(0.),reflector-beauty));
  float grazing=1.-clamp(N.z,0.,1.);
  vec3 subsurface=vec3(.059,.024,.013)*grazing*(.35+.65*fill);
  float facing=max(0.,dot(N,normalize(light+vec3(0.,0.,1.))));
  float zone=1.-smoothstep(.015,.06,cheek);
  float oil=.24+face*(.31*zone+.41*nose+.18*blush+.19*lips+.61*lowerLip);
  float spec=.028*pow(facing,12.)+.052*pow(facing,75.)*oil;
  spec*=.63+detail.r*.46+detail.g*.24+face*(.31-.25*beard-.4*socket);
  spec+=.015*face*blush*pow(facing,6.)*(.58+.77*pores);
  spec+=face*.029*lowerLip*max(.0,N.z)*(.8+.7*variation);
  lit=tint*(beauty+subsurface)*uv.w+vec3(1.,.957,.912)*spec+vec3(.074,.056,.043)*edge;
}else if(kind==2){
  float cs=cos(camera.x),sn=sin(camera.x),up=cos(camera.y),down=sin(camera.y);
  float z=base.z*cs-base.x*sn;
  vec3 axis=vec3(base.x*cs+base.z*sn,base.y*up-z*down,z*up+base.y*down);
  vec3 tangent=normalize(axis-N*dot(axis,N)+vec3(.0001));
  vec3 H=normalize(light+vec3(0.,0.,1.));
  float f=dot(img.rgb,vec3(.42,.49,.09));
  float next=dot(texture2D(cloth,uv.xy+vec2(.0028,.0004),-.45).rgb,vec3(.42,.49,.09));
  float stripe=clamp((f-next)*4.15,-.47,.47);
  float flow=uv.x+.0014*sin(uv.y*12.+uv.x*73.);
  float thread=sin(flow*1460.+1.3*cos(uv.x*233.))*.48+sin(flow*2317.+uv.y*8.)*.36;
  float bundle=sin(uv.x*94.+uv.y*7.)*.61+sin(uv.x*127.-uv.y*4.)*.34;
  float gleam=clamp(.81+f+.94*stripe+.29*thread,.32,1.56);
  float line=dot(H,tangent)+stripe*.21+.038*thread+.071*bundle;
  float streak=exp(-97.*(line+.097)*(line+.097));
  float halo=exp(-16.*(line-.185)*(line-.185));
  float faceLight=clamp(.37+.56*dot(N,light)+.23*N.z,.14,1.);
  float end=uv.w*uv.z;
  vec3 undertone=mix(vec3(.119,.093,.074),vec3(.164,.117,.093),uv.z);
  float local=clamp(.73+.87*f+stripe*.92+end*.11+.147*thread+.125*bundle,.48,1.56);
  vec3 dye=mix(undertone*local,img.rgb*vec3(.633,.602,.578),.41-.18*end);
  float scatter=.075*streak+.059*halo;
  if(uv.z<.5){
    vec3 q=1000.*loom+vec3(2.,-420.,8.);
    float phi=atan(q.x,-q.z+.001);
    float arch=phi*45.+.33*q.y*sin(phi)+2.7*sin(.057*q.y+phi*2.3)+1.7*cos(.031*q.y-phi*4.);
    float group=.5*sin(arch*.39)+.38*sin(arch*.69+sin(.23*arch))+.23*cos(arch*1.13);
    float strand=arch+.43*sin(.034*q.y+arch*.51);
    float fiber=fract(52.982*fract(floor(strand*2.27)*.06711056))-.5;
    float shortSide=(1.-smoothstep(.017,.047,loom.z))*(1.-smoothstep(.467,.498,loom.y));
    float layer=exp(-pow(abs((q.y-11.+5.4*group-2.*sin(phi*6.))/19.),2.));
    vec3 brown=vec3(.125,.097,.081)+vec3(.011,.009,.008)*group+vec3(.029,.026,.024)*fiber;
    dye=mix(dye,brown*(.88+.25*faceLight),shortSide);
    float crop=uv.w*(.78+.17*group+.29*fiber);
    dye+=crop*vec3(.298,.209,.163)+shortSide*vec3(.015,.013,.011)*group;
    scatter=mix(scatter,.057*layer,shortSide);
    gleam=mix(gleam,.84+.24*group+.26*fiber,shortSide);
  }
  float fore=smoothstep(.008,.043,loom.z)*smoothstep(.406,.443,loom.y);
  float curl=1000.*(loom.x+mix(-.009,.006,uv.z));
  float sweep=1000.*(loom.y-.437)+.022*curl*curl+loom.z*168.+1.44*sin(.156*curl+loom.y*85.);
  float locks=.53*sin(.58*sweep)+.34*sin(.94*sweep+curl*.056);
  float filament=fract(52.982*fract(floor((sweep+locks*.46)*2.7)*.06711056))-.5;
  float luster=exp(-pow(abs((curl-7.*locks+12.)/16.),2.));
  vec3 comb=undertone*(.94+.25*locks+.39*filament)+vec3(.05,.041,.033)*luster;
  dye=mix(dye,comb,fore*mix(.84,.46,uv.z));
  // 发束在斜向窗光下形成较宽的亮带，细丝随发网运动。
  scatter*=1.-fore*.47;
  scatter+=fore*(.037+.016*locks+.013*filament)*luster;
  lit=dye*(.63+.21*fill+.183*bounce+.109*N.y+.125*end)
    +vec3(1.,.96,.931)*(gleam*scatter*faceLight+.049*rim)
    +vec3(.016,.014,.012)*edge;
}else if(kind==3){
  vec2 cornea=(uv.xy-vec2(.291,.709))/.114;
  vec2 eye=(cornea+vec2(.064*(uv.z*2.-1.)-.023,.084))*1.045;
  float radius=length(eye);
  float lower=smoothstep(-.43,.8,eye.y);
  float edgeOfIris=smoothstep(.79,1.,radius)*(.7+.30*max(0.,N.z));
  vec2 spoke=eye/max(radius,.001);
  float fibers=.54*sin(spoke.x*43.+spoke.y*22.+radius*5.)+.46*sin(spoke.y*58.+radius*9.);
  float amber=exp(-23.*(radius-.57)*(radius-.57));
  vec3 iris=vec3(.122,.081,.065)+vec3(.343,.263,.212)*img.r*(.46+.93*lower);
  iris+=vec3(.064,.043,.019)*amber+vec3(.031,.023,.016)*fibers;
  iris=mix(vec3(.041,.034,.035),iris,smoothstep(.425,.525,radius))*(1.-.49*edgeOfIris);
  vec3 sclera=mix(vec3(.698,.658,.641),vec3(.604,.467,.423),smoothstep(1.02,2.18,radius));
  vec3 eyeColor=mix(iris,sclera,smoothstep(.873,1.13,radius));
  float corner=smoothstep(1.14,2.41,abs(eye.x));
  float upperShade=1.-smoothstep(-.49,.11,eye.y-.10*eye.x*eye.x);
  float lid=.676+.223*lower+.088*fill-.125*corner-.157*upperShade;
  eyeColor*=1.-vec3(.036,.107,.115)*corner;
  vec2 reflected=cornea+sin(camera.xy)*vec2(.52,.58);
  // 扩大柔光箱的角膜倒影，压低峰值。斜视时反射随可见角膜收窄。
  vec2 mainLamp=(reflected-vec2(-.26,-.365))*vec2(4.4,5.7);
  vec2 card=(reflected-vec2(.231,-.196))*vec2(9.1,8.2);
  float facing=smoothstep(.08,.66,N.z);
  float highlight=facing*(.50*exp(-dot(mainLamp,mainLamp))+.082*exp(-dot(card,card)));
  float tear=eye.y-.627+.113*eye.x*eye.x;
  float wet=.061*exp(-55.*tear*tear)*(1.-corner)*facing;
  lit=eyeColor*lid+vec3(.889,.949,1.)*(highlight+wet+.061*exp(-7.8*(reflected.y+.44)*(reflected.y+.44)));
}else if(kind==4){
  img.a*=uv.z;
  float lowerLash=(1.-smoothstep(.407,.416,loom.y))*smoothstep(.83,.98,uv.z);
  img.a*=1.-.43*lowerLash;
  lit=mix(vec3(.217,.149,.109),vec3(.084,.055,.049),uv.z)*(.76+.24*fill);
}`
