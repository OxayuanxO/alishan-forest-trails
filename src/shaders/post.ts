import { PREC, GLOBALS, NOISE, SHADOW, SKY } from './common';
const HEAD = `${PREC}\nin vec2 vUv; layout(location=0) out vec4 oC;\n`;
export const FS_VERT = `${PREC}\nout vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uInvVP; uniform vec2 uNF;
float linZ(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }
vec3 worldAt(vec2 uv,float d){ vec4 p=uInvVP*vec4(vec3(uv,d)*2.-1.,1.); return p.xyz/p.w; }
`;
export const GTAO = `${HEAD}${DEPTH}${NOISE}` + /* glsl */`
uniform vec2 uRes; uniform vec2 uTanHalf; uniform float uFrame; uniform int uSteps;
vec3 vp(vec2 uv){ float z=linZ(textureLod(tDepth,uv,0.).r); return vec3((uv*2.-1.)*uTanHalf*z,-z); }
void main(){
  float d0=textureLod(tDepth,vUv,0.).r; if(d0>=.999998){ oC=vec4(1.); return; }
  vec3 P=vp(vUv); if(-P.z>90.){ oC=vec4(1.); return; } vec2 px=1./uRes;
  vec3 r=vp(vUv+vec2(px.x,0.)), l=vp(vUv-vec2(px.x,0.)), t=vp(vUv+vec2(0.,px.y)), b=vp(vUv-vec2(0.,px.y));
  vec3 dx=abs(r.z-P.z)<abs(l.z-P.z)?r-P:P-l, dy=abs(t.z-P.z)<abs(b.z-P.z)?t-P:P-b; vec3 N=normalize(cross(dx,dy)), V=normalize(-P);
  float n1=ign(gl_FragCoord.xy+5.588238*mod(uFrame,32.)), n2=hash12(gl_FragCoord.xy+mod(uFrame,17.)*7.3);
  float R=1.1, rad=min(R/(uTanHalf.y*2.*-P.z),.16); float vis=0.;
  for(int s=0;s<2;s++){
    float ph=(float(s)+n1)*1.5707963; vec2 dir=vec2(cos(ph),sin(ph)); vec3 sd=vec3(dir,0.), ax=normalize(cross(sd,V)), ort=sd-dot(sd,V)*V, pn=N-ax*dot(N,ax);
    float pl=length(pn), cn=clamp(dot(pn,V)/max(pl,1e-4),-1.,1.), n=sign(dot(ort,pn))*acos(cn); float hc[2]; hc[0]=-1.; hc[1]=-1.;
    for(int side=0;side<2;side++){ float sg=side==0?1.:-1.;
      for(int j=0;j<uSteps;j++){ float q=(float(j)+n2)/float(uSteps); q*=q; vec2 o=dir*sg*(q*rad+1.5*px.y)*vec2(uRes.y/uRes.x,1.); vec3 S=vp(vUv+o)-P; float len=length(S); float f=clamp(1.-(len-R*.6)/(R*.7),0.,1.); hc[side]=max(hc[side],mix(-1.,dot(S,V)/max(len,1e-4),f)); } }
    float h0=n+max(-acos(hc[1])-n,-1.5707963), h1=n+min(acos(hc[0])-n,1.5707963);
    vis+=pl*.25*((cn+2.*h0*sin(n)-cos(2.*h0-n))+(cn+2.*h1*sin(n)-cos(2.*h1-n)));
  }
  oC=vec4(clamp(vis*.5,0.,1.)); }`;
export const AOBLUR = `${HEAD}${DEPTH}` + /* glsl */`
uniform sampler2D tSrc; uniform vec2 uRes;
void main(){ float z=linZ(textureLod(tDepth,vUv,0.).r); vec4 a=vec4(0.); float w=0.; vec2 px=1./uRes;
  for(int x=-2;x<=2;x++) for(int y=-2;y<=2;y++){ vec2 u=vUv+vec2(x,y)*px; float zz=linZ(textureLod(tDepth,u,0.).r); float k=exp(-float(x*x+y*y)*.22)*exp(-abs(zz-z)/(z*.03+.02)); a+=textureLod(tSrc,u,0.)*k; w+=k; }
  oC=a/max(w,1e-4); }`;
export const FOG_LIB = /* glsl */`
uniform sampler3D uNoise; uniform sampler2D uHeight; uniform vec2 uHRange;
uniform vec4 uFog;   // x: haze density, y: mist density, z: mist height, w: patchiness
uniform vec3 uFogTint;
float groundH(vec2 xz){ return uHRange.x+textureLod(uHeight,(xz-uRect.xy)*uRect.zw,0.).r*uHRange.y; }
float fogDensity(vec3 p){
  float h=max(p.y-groundH(p.xz),0.);
  vec3 q=vec3(p.x-uWindDir.x*uTime*.55,p.y*1.6-uTime*.05,p.z-uWindDir.y*uTime*.55);
  float n=textureLod(uNoise,q*.011,0.).r*.65+textureLod(uNoise,q*.037+.3,0.).r*.35;
  float patchy=mix(1.,smoothstep(.36,.68,n)*2.1,uFog.w);
  return uFog.x*exp(-max(p.y,0.)*.004)+uFog.y*exp(-h/uFog.z)*patchy;
}
float hg(float c,float g){ float g2=g*g; return .0795775*(1.-g2)/pow(1.+g2-2.*g*c,1.5); }
`;
export const VOLUME = `${HEAD}${GLOBALS}${NOISE}${SHADOW}${SKY}${DEPTH}${FOG_LIB}` + /* glsl */`
uniform vec3 uCam; uniform int uVSteps; uniform float uVMax; uniform int uNL; uniform vec4 uLP[6]; uniform vec3 uLC[6];
void main(){
  float d=textureLod(tDepth,vUv,0.).r; vec3 W=worldAt(vUv,min(d,.999998)), rd=W-uCam; float L=length(rd); rd/=L; if(d>=.999998) L=1e5; L=min(L,uVMax);
  float cs=dot(rd,uSunDir), ph=mix(hg(cs,.72),hg(cs,.12),.45); vec3 sc=uSunCol*uSunVis*ph; vec3 amb=uSH[0]*.282095;
  float j=ign(gl_FragCoord.xy+5.588238*mod(uFrame,32.)); vec3 I=vec3(0.); float T=1., prev=0.;
  for(int i=0;i<uVSteps;i++){
    float t1=(float(i)+1.)/float(uVSteps); t1=L*pow(t1,1.7); float dt=t1-prev; float t=prev+dt*j; prev=t1; vec3 p=uCam+rd*t;
    float den=fogDensity(p); if(den<1e-6) continue; float op=canopyOpen(p.xz); float hi=smoothstep(8.,32.,p.y-uFogBase); op=mix(.22+.78*op,1.,hi);
    vec3 S=sc*shadowAt(p)+amb*(op*.85+.04)+uFlash*vec3(.5,.57,.75)*op;
    for(int k=0;k<uNL;k++){ vec3 q=uLP[k].xyz-p; float r2=dot(q,q), f=max(0.,1.-r2/(uLP[k].w*uLP[k].w)); S+=uLC[k]*f*f/(r2+1.2)*.0796; }
    float st=exp(-den*dt); I+=T*(1.-st)*S*uFogTint; T*=st;
  }
  oC=vec4(I,T); }`;
export const COMPOSITE = `${HEAD}${GLOBALS}${NOISE}${SKY}${DEPTH}${FOG_LIB}` + /* glsl */`
uniform sampler2D tColor,tAO,tVol; uniform vec3 uCam; uniform vec2 uVolRes; uniform float uVMax,uSea; uniform bool uAO;
void main(){
  vec4 c=texelFetch(tColor,ivec2(gl_FragCoord.xy),0); float d=texelFetch(tDepth,ivec2(gl_FragCoord.xy),0).r; bool sky=d>=.999998;
  if(uAO&&!sky){ float ao=texture(tAO,vUv).r; float l=dot(c.rgb,vec3(.33)); vec3 mb=max(vec3(ao),ao*(1.+(1.-ao)*vec3(.35,.4,.2))); c.rgb*=mix(vec3(1.),mb,clamp(c.a+.18,0.,1.)); }
  vec3 W=worldAt(vUv,min(d,.999998)), rd=W-uCam; float L=length(rd); rd/=L;
  // far fog + aerial perspective beyond the ray-marched range
  float far=sky?22./max(rd.y+.012,.004):max(L-uVMax,0.);
  if(far>0.){
    float hz=uFog.x*(sky?1.:exp(-max(uCam.y+rd.y*L*.5,0.)*.0032))+uFog.y*.16*exp(-max(rd.y,0.)*6.);
    vec3 hd=normalize(vec3(rd.x,max(rd.y,.0)*.6+.035,rd.z)); vec3 hor=mix(skyLut(hd),uSH[0]*.282095,.45+.4*sat(uFog.y*40.));
    float cs=dot(rd,uSunDir); hor+=uSunCol*uSunVis*hg(cs,.7)*.35*smoothstep(-.05,.15,uSunDir.y)*uFogTint;
    vec3 ext=(sky?vec3(0.):vec3(5.8,13.6,33.1)*1.1e-6+9e-6)+hz; vec3 t=exp(-ext*min(far,60000.));
    // sea of clouds filling the valleys below the ridge
    if(uSea>.001&&!sky&&W.y<uSea*0.-20.){ float n=textureLod(uNoise,vec3(W.xz*.00035+uTime*.0004,.3),0.).r*.6+textureLod(uNoise,vec3(W.xz*.0012-uTime*.0006,.7),0.).r*.4; float top=-190.+n*240.; float th=max(top-W.y,0.)/max(-rd.y+.06,.06); t*=mix(1.,exp(-th*.02),uSea*smoothstep(300.,900.,L)); hor=mix(hor,uSH[0]*.282095*1.25+uSunCol*uSunVis*.09*(.4+n),uSea*sat(th*.02)); }
    c.rgb=c.rgb*t+hor*(1.-t);
  }
  // depth-aware upsample of the half-res volume
  vec2 g=vUv*uVolRes-.5, f=fract(g); vec2 b=(floor(g)+.5)/uVolRes; float z=linZ(d); vec4 v=vec4(0.); float w=0.;
  for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1); vec2 u=b+o/uVolRes; float zz=linZ(textureLod(tDepth,u,0.).r); float k=mix(1.-f.x,f.x,o.x)*mix(1.-f.y,f.y,o.y)+.001; k/=1e-3+abs(zz-z)/max(z,.1)+.02; v+=textureLod(tVol,u,0.)*k; w+=k; }
  v/=w; c.rgb=c.rgb*v.a+v.rgb; oC=vec4(max(c.rgb,vec3(0.)),1.); }`;
export const TAAU = `${HEAD}${DEPTH}` + /* glsl */`
uniform sampler2D tCur,tHist; uniform vec2 uRes,uORes,uJit; uniform mat4 uPrevVP; uniform float uReset;
vec3 tm(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); } vec3 itm(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),1e-4); }
vec3 y4(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); } vec3 r4(vec3 c){ float t=c.x-c.z; return vec3(t+c.y,c.x+c.z,t-c.y); }
vec3 hist(vec2 uv){ vec2 p=uv*uORes, c=floor(p-.5)+.5, f=p-c; vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w12=w1+w2; vec2 a=(c-1.)/uORes, b=(c+w2/w12)/uORes, d=(c+2.)/uORes;
  vec4 r=vec4(textureLod(tHist,vec2(b.x,a.y),0.).rgb,1.)*w12.x*w0.y+vec4(textureLod(tHist,vec2(a.x,b.y),0.).rgb,1.)*w0.x*w12.y+vec4(textureLod(tHist,b,0.).rgb,1.)*w12.x*w12.y+vec4(textureLod(tHist,vec2(d.x,b.y),0.).rgb,1.)*w3.x*w12.y+vec4(textureLod(tHist,vec2(b.x,d.y),0.).rgb,1.)*w12.x*w3.y; return max(r.rgb/r.a,vec3(0.)); }
void main(){
  vec2 pos=vUv*uRes; ivec2 c=ivec2(floor(pos)), mx=ivec2(uRes)-1; vec3 m1=vec3(0.),m2=vec3(0.),acc=vec3(0.); float w=0.,best=1.,wm=0.; ivec2 bi=c;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++){ ivec2 q=clamp(c+ivec2(x,y),ivec2(0),mx); vec3 s=y4(tm(texelFetch(tCur,q,0).rgb)); float z=texelFetch(tDepth,q,0).r; if(z<best){ best=z; bi=q; } vec2 o=vec2(c+ivec2(x,y))+.5-uJit-pos; float k=exp(-2.1*dot(o,o)); acc+=s*k; w+=k; wm=max(wm,k); m1+=s; m2+=s*s; }
  acc/=w; m1/=9.; m2=sqrt(max(m2/9.-m1*m1,vec3(0.)));
  vec3 W=worldAt((vec2(bi)+.5)/uRes,best); vec4 pc=uPrevVP*vec4(W,1.); vec2 pu=pc.xy/pc.w*.5+.5; vec2 off=(vec2(bi)+.5-uJit)/uRes-vUv; pu-=off;
  float mv=length((pu-vUv)*uORes); if(uReset>.5||any(lessThan(pu,vec2(0.)))||any(greaterThan(pu,vec2(1.)))||pc.w<=0.){ oC=vec4(itm(max(r4(acc),vec3(0.))),1.); return; }
  vec3 h=y4(tm(hist(pu))); float g=mix(1.6,1.05,clamp(mv*.08,0.,1.)); vec3 lo=m1-g*m2,hi=m1+g*m2; lo=min(lo,acc); hi=max(hi,acc); vec3 ce=(lo+hi)*.5, e=(hi-lo)*.5+1e-5, dv=h-ce; float mxv=max(abs(dv.x/e.x),max(abs(dv.y/e.y),abs(dv.z/e.z))); h=mxv>1.?ce+dv/mxv:h;
  float al=clamp(.045+.075*clamp(mv*.12,0.,1.),0.,1.)*mix(.35,1.,wm)*1.5; oC=vec4(min(itm(max(r4(mix(h,acc,al)),vec3(0.))),vec3(3000.)),1.); }`;
export const DOWN = `${HEAD}` + /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTx; uniform float uFirst;
vec3 k(vec2 o){ vec3 c=textureLod(tSrc,vUv+o*uTx,0.).rgb; return uFirst>.5?c/(1.+dot(c,vec3(.2,.7,.1))*.15):c; }
void main(){ vec3 c=k(vec2(0.))*.125+(k(vec2(-2,2))+k(vec2(2,2))+k(vec2(-2,-2))+k(vec2(2,-2)))*.03125+(k(vec2(0,2))+k(vec2(-2,0))+k(vec2(2,0))+k(vec2(0,-2)))*.0625+(k(vec2(-1,1))+k(vec2(1,1))+k(vec2(-1,-1))+k(vec2(1,-1)))*.125; oC=vec4(min(c,vec3(500.)),1.); }`;
export const UP = `${HEAD}` + /* glsl */`
uniform sampler2D tSrc,tBase; uniform vec2 uTx; uniform float uK;
void main(){ vec3 c=vec3(0.); for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) c+=textureLod(tSrc,vUv+vec2(x,y)*uTx,0.).rgb*float((2-abs(x))*(2-abs(y)))/16.; oC=vec4(mix(textureLod(tBase,vUv,0.).rgb,c,uK),1.); }`;
export const EXPOSE = `${HEAD}` + /* glsl */`
uniform sampler2D tSrc,tPrev; uniform float uDt,uReset;
void main(){ float s=0.,w=0.; for(int x=0;x<12;x++) for(int y=0;y<12;y++){ vec2 u=(vec2(x,y)+.5)/12.; float k=exp(-dot(u-vec2(.5,.45),u-vec2(.5,.45))*4.); s+=log2(max(dot(textureLod(tSrc,u,0.).rgb,vec3(.2126,.7152,.0722)),1e-5))*k; w+=k; }
  float l=s/w, p=texelFetch(tPrev,ivec2(0),0).r; if(uReset>.5) p=l; float r=l>p?1.7:.75; oC=vec4(p+(l-p)*(1.-exp(-uDt*r)),0.,0.,1.); }`;
export const FINAL = `${HEAD}${NOISE}` + /* glsl */`
uniform sampler2D tSrc,tBloom,tExp,tBase; uniform vec2 uRes; uniform float uTimeF,uEV,uSharp,uVig,uGrain,uSat,uCon,uBloom,uFade,uLens,uAuto; uniform vec3 uTemp;
const mat3 AI=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);
const mat3 AO=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);
vec3 agx(vec3 v){ v=clamp((log2(max(AI*v,1e-10))+12.47393)/16.5,0.,1.); vec3 x=v*v,y=x*x; return 15.5*y*x-40.14*y*v+31.96*y-6.868*x*v+.4298*x+.1191*v-.00232; }
void main(){
  vec2 uv=vUv, px=1./uRes; vec2 cc=uv-.5; vec3 c=textureLod(tSrc,uv,0.).rgb;
  vec3 n=textureLod(tSrc,uv+vec2(0,px.y),0.).rgb,s=textureLod(tSrc,uv-vec2(0,px.y),0.).rgb,e=textureLod(tSrc,uv+vec2(px.x,0),0.).rgb,w=textureLod(tSrc,uv-vec2(px.x,0),0.).rgb;
  vec3 mn=min(c,min(min(n,s),min(e,w))), mx=max(c,max(max(n,s),max(e,w))); vec3 am=sqrt(clamp(min(mn,2.*mx-mn)/max(mx,1e-5)*.5+.0,0.,1.)); vec3 kw=-am*mix(.0,.22,uSharp); c=max((c+(n+s+e+w)*kw)/(1.+4.*kw),vec3(0.));
  c=mix(c,textureLod(tBloom,uv,0.).rgb,uBloom);
  float avg=texelFetch(tExp,ivec2(0),0).r; float key=mix(-2.55,-3.25,smoothstep(-3.,-8.5,avg)); float ev=clamp(key-avg,-7.,9.2)*uAuto; // keep nights dark
  vec3 bl=textureLod(tBase,uv,0.).rgb; float lb=log2(max(dot(bl,vec3(.2126,.7152,.0722)),1e-5)); float le=clamp((avg-lb)*.30,-1.15,.85)*uAuto; c*=exp2(ev+uEV+le)*uTemp; c*=mix(1.,1.-smoothstep(.15,.95,dot(cc,cc)*2.2),uVig);
  c=agx(c); c=AO*c; c=pow(max(c,vec3(0.)),vec3(2.2));
  float l=dot(c,vec3(.2126,.7152,.0722)); c=max(mix(vec3(l),c,uSat),vec3(0.)); c=pow(c/.18,vec3(uCon))*.18; c=c*(1.+.02*(1.-l));
  c=mix(12.92*c,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(vec3(.0031308),c));
  float gr=hash12(gl_FragCoord.xy+fract(uTimeF)*913.)-.5; c+=gr*(uGrain*(1.-.6*l)+1./255.); oC=vec4(c*uFade,1.); }`;
