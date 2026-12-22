// GLSL shared by every surface: sky/ambient, cascaded shadows, wetness, snow, local lights, PBR shading.
export const PREC = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
precision highp sampler2DArray; precision highp sampler2DShadow;
#define PI 3.14159265
#define sat(x) clamp(x, 0.0, 1.0)
`;
export const GLOBALS = /* glsl */`
uniform float uTime, uWet, uRain, uSnow, uWind, uFrame, uFlash, uSunVis, uFogBase;
uniform vec3 uSunDir, uSunCol, uSH[9], uGround;
uniform vec2 uWindDir;
uniform vec4 uRect;       // near-terrain rect: x0, z0, 1/size, 1/size
uniform sampler2D uMask;  // wear, cover, openness, gravel
`;
export const NOISE = /* glsl */`
float hash11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x),mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
float hash13(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); vec2 e=vec2(0,1); return mix(mix(mix(hash13(i),hash13(i+e.yxx),f.x),mix(hash13(i+e.xyx),hash13(i+e.yyx),f.x),f.y),mix(mix(hash13(i+e.xxy),hash13(i+e.yxy),f.x),mix(hash13(i+e.xyy),hash13(i+e.yyy),f.x),f.y),f.z); }
float fbm(vec3 p){ return .53*vnoise(p)+.27*vnoise(p.yzx*2.03+3.1)+.135*vnoise(p.zxy*4.1+7.7); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;
export const WIND = /* glsl */`
// layered wind: gust front travelling downwind + branch sway + leaf flutter. w: x=trunk y=branch z=flutter
vec3 windOffset(vec3 wp, vec3 w, float ph){
  float t=uTime, along=dot(wp.xz,uWindDir);
  float gust=.55+.45*sin(along*.045-t*.55)+.25*sin(along*.11-t*1.3+wp.x*.05);
  float g=uWind*gust;
  vec3 d=vec3(uWindDir.x,0.,uWindDir.y);
  vec3 o=d*w.x*(g*.9+.25*uWind*sin(t*.9+ph*6.28));
  o+=(d*.6+vec3(-uWindDir.y,.35,uWindDir.x)*sin(t*1.7+ph*17.+along*.3))*w.y*(.18+g)*.55;
  o+=vec3(sin(t*5.1+wp.x*2.3+ph*40.),sin(t*6.3+wp.y*2.9+ph*20.),sin(t*5.7+wp.z*2.1))*w.z*(.12+g)*.35;
  return o;
}
`;
export const SHADOW = /* glsl */`
uniform mat4 uShMat[3]; uniform vec3 uShPerM, uShBias; uniform float uShTexel; uniform int uShTaps;
uniform sampler2DShadow uShTex;
const vec2 shOff[3]=vec2[3](vec2(0.),vec2(.5,0.),vec2(0.,.5));
float canopyOpen(vec2 xz){ return textureLod(uMask,(xz-uRect.xy)*uRect.zw,0.).b; }
float shadowAt(vec3 p){ // single tap, for volumetrics
  for(int i=0;i<3;i++){ vec3 l=(uShMat[i]*vec4(p,1.)).xyz; vec2 m=abs(l.xy-.5); if(max(m.x,m.y)<.49&&l.z<1.&&l.z>0.) return texture(uShTex,vec3(l.xy*.5+shOff[i],l.z)); }
  return smoothstep(.1,.75,canopyOpen(p.xz)+clamp((p.y-20.)*.03,0.,1.));
}
float shadowPCF(vec3 p, vec3 n, float soft){
  float a=ign(gl_FragCoord.xy+5.588238*mod(uFrame,32.))*6.2831853;
  for(int i=0;i<3;i++){
    vec3 l=(uShMat[i]*vec4(p+n*uShBias[i],1.)).xyz; vec2 m=abs(l.xy-.5); float e=max(m.x,m.y);
    if(e<.488&&l.z<1.&&l.z>0.){
      float r=max(soft*uShPerM[i],uShTexel*1.6), s=0.;
      for(int k=0;k<uShTaps;k++){ float q=sqrt((float(k)+.5)/float(uShTaps)), t=float(k)*2.3999632+a; s+=texture(uShTex,vec3((clamp(l.xy+vec2(cos(t),sin(t))*q*r,.002,.998))*.5+shOff[i],l.z)); }
      s/=float(uShTaps);
      if(i==2){ float f=smoothstep(.42,.488,e); s=mix(s,smoothstep(.1,.75,canopyOpen(p.xz)+clamp((p.y-14.)*.03,0.,1.)),f); }
      return s;
    }
  }
  return smoothstep(.1,.75,canopyOpen(p.xz)+clamp((p.y-14.)*.03,0.,1.));
}
`;
export const SKY = /* glsl */`
uniform sampler2D uSkyLut;
vec3 skyLut(vec3 d){ float el=asin(clamp(d.y,-1.,1.))/(PI*.5); float v=sign(el)*sqrt(abs(el))*.5+.5; return textureLod(uSkyLut,vec2(atan(d.z,d.x)/6.2831853,v),0.).rgb; }
vec3 shIrr(vec3 n){ // irradiance / PI
  vec3 r=uSH[0]*.282095+.6667*(uSH[1]*.488603*n.y+uSH[2]*.488603*n.z+uSH[3]*.488603*n.x)
   +.25*(uSH[4]*1.092548*n.x*n.y+uSH[5]*1.092548*n.y*n.z+uSH[6]*.315392*(3.*n.z*n.z-1.)+uSH[7]*1.092548*n.x*n.z+uSH[8]*.546274*(n.x*n.x-n.y*n.y));
  return max(r,vec3(0.));
}
`;
export const LIGHTING = /* glsl */`
uniform int uNL; uniform vec4 uLP[6]; uniform vec3 uLC[6];
uniform sampler2D uRoof; uniform vec4 uRoofRect;
struct Surf{ vec3 alb; vec3 n; vec3 gn; float rough; float ao; float trans; float spec; float metal; vec3 emis; float porous; float soft; };
Surf newSurf(){ Surf s; s.alb=vec3(.5); s.n=vec3(0,1,0); s.gn=s.n; s.rough=.8; s.ao=1.; s.trans=0.; s.spec=.04; s.metal=0.; s.emis=vec3(0.); s.porous=1.; s.soft=.11; return s; }
float underRoof(vec3 p){ vec2 u=(p.xz-uRoofRect.xy)*uRoofRect.zw; if(any(greaterThan(abs(u-.5),vec2(.499)))) return 0.; vec2 h=textureLod(uRoof,u,0.).rg; return smoothstep(.05,.35,h.r-p.y)*smoothstep(.15,.85,h.g); }
float openness(vec3 p){ // sky visibility under the canopy, rising through the crown layer
  vec2 u=(p.xz-uRect.xy)*uRect.zw; float o=texture(uMask,u).b; float out_=step(.5,max(abs(u.x-.5),abs(u.y-.5)));
  return mix(mix(.30+.70*o,1.,smoothstep(9.,34.,p.y-uFogBase)),1.,out_);
}
void weather(inout Surf s, vec3 p, float open_){
  float roof=underRoof(p); s.ao*=1.-.35*roof;
  float up=s.gn.y;
  if(uWet>.001){
    float w=uWet*(1.-roof)*mix(.45,1.,smoothstep(-.2,.6,up));
    float pud=smoothstep(.93,.995,up)*smoothstep(.52,.70,fbm(p.xz*.55)+.12*uWet)*w*(1.-s.trans);
    s.alb*=mix(1.,mix(.72,.42,s.porous),w); s.alb*=mix(1.,.8,pud);
    s.rough=mix(s.rough,mix(.42,.20,1.-s.porous*.5),w*.85); s.rough=mix(s.rough,.045,pud); s.spec=mix(s.spec,.03,w);
    vec3 rn=s.gn;
    if(uRain>.01&&pud>.05){ vec2 q=p.xz*5.; vec2 ip=floor(q), fp=fract(q)-.5; vec2 h=hash22(ip); float t=fract(uTime*1.3+h.x); vec2 c=(h-.5)*.5; float d=length(fp-c); float w2=sin((d-t*.5)*38.)*smoothstep(.5,.0,t)*smoothstep(.12,.0,abs(d-t*.5)); rn=normalize(rn+vec3((fp-c)/max(d,.01)*w2*.22*uRain,0.).xzy); }
    s.n=normalize(mix(s.n,rn,pud*.9));
  }
  if(uSnow>.001){
    float nz=fbm(p.xz*2.3+p.y)*.5+vnoise(p.xz*17.)*.12; float c=smoothstep(.38,.62,s.gn.y*.75+nz*.7-.52+uSnow*.62)*(1.-roof)*mix(.55,1.,open_)*step(.01,uSnow);
    if(s.trans>0.) s.alb*=mix(1.,.72,uSnow); if(s.trans>0.) c=smoothstep(.30,.62,c*.62+(vnoise(p.xz*9.+p.y*7.)-.5)*.75+.05); s.alb=mix(s.alb,vec3(.82,.86,.92),c); s.rough=mix(s.rough,.72,c); s.n=normalize(mix(s.n,s.gn,c*.75)); s.trans*=1.-c*.7; s.metal*=1.-c;
  }
}
float ggxD(float nh,float a){ float a2=a*a,d=nh*nh*(a2-1.)+1.; return a2/(PI*d*d); }
float visS(float nl,float nv,float a){ float k=a*.5+.0001; return .25/((nl*(1.-k)+k)*(nv*(1.-k)+k)); }
// returns rgb = radiance, a = fraction of it that is ambient (so SSAO only darkens indirect light)
vec4 shade(Surf s, vec3 p, vec3 V){
  float open_=openness(p); weather(s,p,open_);
  vec3 L=uSunDir; float nl=dot(s.n,L), nv=max(dot(s.n,V),.001);
  vec3 f0=mix(vec3(s.spec),s.alb,s.metal), dif=s.alb*(1.-s.metal);
  vec3 sun=vec3(0.); vec3 sc=uSunCol*uSunVis;
  float facing=max(nl,s.trans>0.?sat(-nl)+.2:0.);
  if(facing>0.&&max(sc.r,max(sc.g,sc.b))>1e-5){
    float sh=shadowPCF(p,s.trans>0.?L*.4:s.gn,s.soft);
    if(sh>.001){
      vec3 H=normalize(L+V); float nh=sat(dot(s.n,H)), vh=sat(dot(V,H)), a=max(s.rough*s.rough,.004);
      vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
      if(s.trans>0.){
        float wrap=sat((nl+.35)/1.35); float back=sat(-nl*.7+.3), fw=pow(sat(dot(-V,L)),5.);
        sun=dif/PI*(wrap*.85)+s.alb*vec3(1.25,1.18,.42)*s.trans*(back*.34+fw*1.1)/PI;
        sun+=F*ggxD(nh,max(a,.12))*visS(max(nl,.05),nv,a)*sat(nl)*.7;
      } else sun=(dif/PI*(1.-F)+F*ggxD(nh,a)*visS(nl,nv,a))*nl;
      sun*=sc*sh;
    }
  }
  // indirect: sky through the canopy, green-filtered light under it, warm ground bounce
  float cover=1.-open_;
  vec3 sky=shIrr(s.n)*open_*mix(open_,1.,.45); if(s.trans>0.) sky=mix(sky,dot(sky,vec3(.3,.6,.1))*vec3(1.02,1.05,.72),.62);
  vec3 avg=uSH[0]*.282095; vec3 key=sc*max(uSunDir.y,.08)/PI;
  vec3 leaf=(avg*.55+key*.10)*vec3(.80,1.,.52)*cover*(.62+.38*s.n.y);
  vec3 bounce=(avg*open_+key*mix(.10,.55,open_))*uGround*(.5-.5*s.n.y);
  vec3 amb=dif*(sky+leaf+bounce+uFlash*vec3(.55,.62,.8)*open_*(.6+.4*s.n.y))*s.ao;
  if(s.trans>0.) amb+=s.alb*s.trans*shIrr(-s.n)*open_*vec3(.9,1.,.4)*.35*s.ao;
  vec3 R=reflect(-V,s.n); vec3 Fa=f0+(max(vec3(1.-s.rough),f0)-f0)*pow(1.-nv,5.);
  vec3 rs=mix(skyLut(normalize(vec3(R.x,abs(R.y)+.02,R.z))),shIrr(R),smoothstep(.05,.55,s.rough));
  float ro=sat(R.y*2.5+.25)*mix(open_*open_,1.,.0); vec3 refl=mix(avg*vec3(.10,.125,.07)+leaf*.30,rs,ro);
  amb+=refl*Fa*mix(1.,s.ao,.8)*(1.-s.rough*.45);
  vec3 loc=vec3(0.);
  for(int i=0;i<uNL;i++){ vec3 d=uLP[i].xyz-p; float r2=dot(d,d), R2=uLP[i].w*uLP[i].w; if(r2<R2){ float f=1.-r2/R2; d*=inversesqrt(r2); float n1=s.trans>0.?sat(dot(s.n,d)*.5+.5):sat(dot(s.n,d)); vec3 H=normalize(d+V); float a=max(s.rough*s.rough,.01); loc+=uLC[i]*f*f/(r2+.35)*(dif/PI*n1+f0*ggxD(sat(dot(s.n,H)),a)*n1*.25); } }
  vec3 c=sun+amb+loc+s.emis; float la=dot(amb,vec3(.3,.6,.1)), lt=dot(c,vec3(.3,.6,.1));
  return vec4(min(c,vec3(2000.)),sat(la/max(lt,1e-6)));
}
`;
export const TEXARR = /* glsl */`
uniform sampler2DArray uTexC, uTexN;
vec3 unpackN(vec2 xy){ vec2 n=xy*2.-1.; return vec3(n,sqrt(max(1.-dot(n,n),.04))); }
mat3 tbn(vec3 n, vec3 p, vec2 uv){ vec3 dp1=dFdx(p),dp2=dFdy(p); vec2 d1=dFdx(uv),d2=dFdy(uv); vec3 a=cross(dp2,n),b=cross(n,dp1); vec3 T=a*d1.x+b*d2.x, B=a*d1.y+b*d2.y; float m=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20)); return mat3(T*m,B*m,n); }
vec3 perturb(vec3 n, vec3 p, vec2 uv, vec2 nxy, float k){ vec3 t=unpackN(nxy); t.xy*=k; return normalize(tbn(n,p,uv)*t); }
// triplanar with sharp blend; returns albedo, height; adjusts normal
void triplanar(float layer, vec3 p, float sc, inout vec3 n, out vec3 col, out float h, float k){
  vec3 w=pow(abs(n),vec3(5.)); w/=w.x+w.y+w.z; vec3 q=p*sc; vec2 ux=q.zy*vec2(1,-1), uy=q.xz, uz=q.xy*vec2(1,-1);
  vec3 nx=texture(uTexN,vec3(ux,layer),-.6).rgb, ny=texture(uTexN,vec3(uy,layer),-.6).rgb, nz=texture(uTexN,vec3(uz,layer),-.6).rgb;
  col=texture(uTexC,vec3(ux,layer),-.6).rgb*w.x+texture(uTexC,vec3(uy,layer),-.6).rgb*w.y+texture(uTexC,vec3(uz,layer),-.6).rgb*w.z; h=nx.b*w.x+ny.b*w.y+nz.b*w.z;
  vec2 a=nx.xy*2.-1., b=ny.xy*2.-1., c=nz.xy*2.-1.;
  n=normalize(n+k*(vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,-b.y)*w.y+vec3(c.x,c.y,0.)*w.z));
}
`;
export const LAYER = { litter: 0, mossy: 1, grass: 2, dirt: 3, gravel: 4, rock: 5, moss: 6, snow: 7, cedar: 8, cypress: 9, bark: 10, plank: 11, wood: 12, herring: 13, stone: 14, block: 15, roof: 16 } as const;
export const LAYER_FILES = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'moss', 'snow', 'cedar', 'cypress', 'bark', 'plank', 'wood', 'herring', 'stone', 'block', 'roof'];
