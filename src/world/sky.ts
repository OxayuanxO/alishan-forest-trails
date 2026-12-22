import * as THREE from 'three';
import { G } from '../core/materials';
import { Pass, type Quality } from '../core/pipeline';
import { PREC, GLOBALS, NOISE, SKY } from '../shaders/common';
import { Atmosphere } from '../core/atmosphere';
import type { WorldData } from './data';

const CLOUD_FS = `${PREC}${GLOBALS}${NOISE}${SKY}` + /* glsl */`
in vec2 vUv; layout(location=0) out vec4 oC;
uniform sampler3D uNoise; uniform float uCover,uDense,uCirrus,uCT; uniform int uCSteps; uniform vec3 uCloudSun;
const float B0=1300., B1=3300.;
float dens(vec3 p,bool hi){ float h=(p.y-B0)/(B1-B0); if(h<0.||h>1.) return 0.; vec3 q=p; q.xz+=uWindDir*(uCT*9.+h*500.); float n=textureLod(uNoise,q*vec3(.00011,.00019,.00011),0.).r; float cov=textureLod(uNoise,vec3(q.xz*.000021,.37),0.).r; float c=uCover*1.12+(cov-.5)*.55*(1.-uCover*.7);
  float prof=smoothstep(0.,.12,h)*smoothstep(1.,mix(.35,.75,uCover),h); float d=smoothstep(1.-c,1.-c+.34,n*prof+.02*uCover); if(d<=0.) return 0.; if(hi){ float e=textureLod(uNoise,q*.00062+vec3(0.,-uCT*.0009,0.),0.).g; d=max(0.,d-(1.-e)*.34*(1.-d)); } return d*uDense; }
void main(){
  vec2 u=(vUv*2.-1.)*1.06; float r2=dot(u,u); vec3 rd=vec3(2.*u.x,1.-r2,2.*u.y)/(1.+r2); if(rd.y<.004){ oC=vec4(0.,0.,0.,1.); return; }
  // curved shell so the deck meets the horizon naturally
  float R=6.36e6; float t0=(sqrt(rd.y*rd.y*R*R+2.*R*B0)-rd.y*R), t1=(sqrt(rd.y*rd.y*R*R+2.*R*B1)-rd.y*R); t1=min(t1,t0+16000.); float dt=(t1-t0)/float(uCSteps); float t=t0+dt*hash12(gl_FragCoord.xy); vec3 I=vec3(0.); float T=1.; float cs=dot(rd,uSunDir);
  float ph=mix(.0795775*(1.-.64)/pow(1.+.64-1.6*cs,1.5),.0795775*(1.-.04)/pow(1.+.04+.4*cs,1.5),.45); vec3 amb=uSH[0]*.282095, zen=skyLut(vec3(0,1,0)); float dist=0.,dw=0.;
  for(int i=0;i<uCSteps;i++){ vec3 p=rd*t; float y=p.y+t*t/(2.*R)*(1.-rd.y*rd.y); p.y=y; float d=dens(p,true); if(d>.001){ float od=0.; float s=70.; vec3 q=p; for(int k=0;k<5;k++){ q+=uSunDir*s; od+=dens(q,false)*s; s*=1.75; } float h=(y-B0)/(B1-B0); float sg=.0125; float tl=exp(-od*sg)+.28*exp(-od*sg*.22)*(1.-uCover*.45); float pw=1.-.55*exp(-d*dt*sg*1.6);
      vec3 S=uCloudSun*tl*ph*pw*3.1+(amb*.55+zen*.55)*(.38+.62*h)*mix(1.,.62,uDense*.4)+uFlash*vec3(.8,.85,1.)*1.6; float st=exp(-d*sg*dt); I+=T*(1.-st)*S; dist+=T*(1.-st)*t; dw+=T*(1.-st); T*=st; if(T<.01) break; } t+=dt; }
  float hz=1.-exp(-(dw>0.?dist/dw:0.)*2.6e-5); vec3 hc=skyLut(normalize(vec3(rd.x,max(rd.y,.03),rd.z))); I=mix(I,hc*(1.-T),hz);
  // high cirrus
  vec2 cp=rd.xz/(rd.y+.09)*7.; cp+=uWindDir*uCT*.004; float ci=fbm(cp*vec2(.35,1.1)+fbm(cp*.7)*1.4); ci=smoothstep(.5,.9,ci)*uCirrus*smoothstep(.02,.25,rd.y); vec3 cc=uCloudSun*(.12+.9*ph)*.55+amb*.45; I+=T*ci*cc; T*=1.-ci*.65;
  oC=vec4(min(I,vec3(500.)),T); }`;
const SKY_VS = `${PREC}\nuniform mat4 uIP; uniform mat3 uCW; out vec3 vD; void main(){ vec4 p=uIP*vec4(position.xy,1.,1.); vD=uCW*(p.xyz/p.w); gl_Position=vec4(position.xy,1.,1.); }`;
const SKY_FS = `${PREC}${GLOBALS}${NOISE}${SKY}` + /* glsl */`
in vec3 vD; layout(location=0) out vec4 oC; uniform sampler2D tCA,tCB; uniform float uMix; uniform vec3 uTrueSun,uSunDisc,uMoonDir,uMoonCol; uniform mat3 uStar; uniform float uStarI;
vec2 hem(vec3 d){ return d.xz/(1.+max(d.y,-.05))/1.06*.5+.5; }
void main(){ vec3 d=normalize(vD); vec3 c=skyLut(d); vec4 cl=mix(textureLod(tCA,hem(d),0.),textureLod(tCB,hem(d),0.),uMix); cl=mix(vec4(0.,0.,0.,1.),cl,smoothstep(-.03,.02,d.y));
  float cs=dot(d,uTrueSun); float ang=acos(clamp(cs,-1.,1.)); c+=uSunDisc*(smoothstep(.0052,.0044,ang)*(1.-.45*sat(ang/.0047)*sat(ang/.0047))*900.+.35*exp(-ang*60.)+.02*exp(-ang*9.));
  // Milky Way in galactic coordinates
  if(uStarI>.001){ vec3 e=d*uStar; vec3 gp=vec3(-.8676,-.1981,.4560), gc=vec3(-.0549,-.8734,-.4838); float b=dot(e,gp); vec3 g2=cross(gp,gc); float l=atan(dot(e,g2),dot(e,gc)); float core=exp(-l*l*.55); float bw=.10+.10*core; vec2 q=vec2(l*3.2,b*9.); float n=fbm(q*1.7+3.)*.6+fbm(q*5.)*.4; float dust=smoothstep(.42,.72,fbm(q*vec2(2.1,3.4)+9.)+.18*exp(-b*b*300.)); float mw=exp(-b*b/(bw*bw))*(.28+1.25*core)*(.35+n)*(1.-.82*dust*exp(-b*b*90.)); c+=vec3(1.,.93,.86)*mw*.0011*uStarI; vec2 sp=vec2(l,b)*260.; float st=step(.988,hash12(floor(sp)))*hash12(floor(sp)+7.)*smoothstep(.45,.0,length(fract(sp)-.5)); c+=st*mw*.012*uStarI; }
  float mc=dot(d,uMoonDir); if(mc>.99985){ vec3 u=normalize(cross(uMoonDir,vec3(0.,1.,.01))), v=cross(u,uMoonDir); vec2 q=vec2(dot(d,u),dot(d,v))/.0082; float r2=dot(q,q); if(r2<1.){ vec3 n=normalize(u*q.x+v*q.y-uMoonDir*sqrt(1.-r2)); float li=smoothstep(-.02,.25,dot(n,uTrueSun)); float ma=.62+.5*smoothstep(.35,.7,fbm(q*2.2+4.)); c=mix(c,c*.2+uMoonCol*(li*ma+.012),smoothstep(1.,.9,r2)); } }
  c+=uMoonCol*.012*pow(sat(mc),900.);
  c=c*cl.a+cl.rgb; float gnd=smoothstep(.0,-.06,d.y); c=mix(c,skyLut(normalize(vec3(d.x,.02,d.z)))*.8,gnd); oC=vec4(min(c,vec3(3000.)),0.); }`;

export class Sky {
  atmo = new Atmosphere(); group = new THREE.Group(); cloud: Pass; rts: THREE.WebGLRenderTarget[]; work: THREE.WebGLRenderTarget; cu: Record<string, THREE.IUniform>; su: Record<string, THREE.IUniform>; stars: THREE.Points;
  tile = 0; readonly tiles = 24; mixT = 0; cur = 0; first = 3; size: number;
  constructor(w: WorldData, q: Quality) {
    this.size = q.cloud; const mk = () => new THREE.WebGLRenderTarget(q.cloud, q.cloud, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false });
    this.rts = [mk(), mk()]; this.work = mk(); G.uSkyLut.value = this.atmo.texture;
    this.cu = { ...G, uCover: { value: 0.3 }, uDense: { value: 1 }, uCirrus: { value: 0.4 }, uCT: { value: 0 }, uCSteps: { value: q.cloudSteps }, uCloudSun: { value: new THREE.Vector3() } }; this.cloud = new Pass(CLOUD_FS, this.cu);
    this.su = { ...G, uIP: { value: new THREE.Matrix4() }, uCW: { value: new THREE.Matrix3() }, tCA: { value: null }, tCB: { value: null }, uMix: { value: 0 }, uTrueSun: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Vector3() }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) }, uMoonCol: { value: new THREE.Vector3() }, uStar: { value: new THREE.Matrix3() }, uStarI: { value: 0 } };
    const m = new THREE.Mesh(Pass.geo, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.su, vertexShader: SKY_VS, fragmentShader: SKY_FS, depthWrite: false, depthFunc: THREE.LessEqualDepth })); m.frustumCulled = false; m.renderOrder = 900; this.group.add(m);
    const s = w.stars, n = s.length / 4, p = new Float32Array(n * 3), a = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const ra = s[i * 4], de = s[i * 4 + 1]; p[i * 3] = Math.cos(de) * Math.cos(ra); p[i * 3 + 1] = Math.cos(de) * Math.sin(ra); p[i * 3 + 2] = Math.sin(de); a[i * 2] = s[i * 4 + 2]; a[i * 2 + 1] = s[i * 4 + 3]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aM', new THREE.BufferAttribute(a, 2));
    this.stars = new THREE.Points(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.su, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, depthWrite: false, depthFunc: THREE.LessEqualDepth,
      vertexShader: `${PREC}${GLOBALS}\nin vec2 aM; uniform mat3 uStar; uniform float uStarI; uniform sampler2D tCA,tCB; uniform float uMix; out vec3 vC; void main(){ vec3 d=uStar*position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*d,1.); gl_Position=vec4(p.xy,p.w*.9999995,p.w); vec2 u=d.xz/(1.+max(d.y,-.05))/1.06*.5+.5; float cl=mix(textureLod(tCA,u,0.).a,textureLod(tCB,u,0.).a,uMix); float I=pow(2.512,-aM.x)*.55; float tw=1.+.35*sin(uTime*(6.+aM.y*3.)+position.x*900.)*(1.2-d.y); float t=clamp(aM.y,-.3,1.8); vec3 c=t<.5?mix(vec3(.62,.75,1.),vec3(1.,.97,.93),(t+.3)/.8):mix(vec3(1.,.97,.93),vec3(1.,.62,.34),(t-.5)/1.3); vC=c*I*tw*uStarI*cl*smoothstep(.0,.16,d.y); gl_PointSize=2.2; }`,
      fragmentShader: `${PREC}\nin vec3 vC; layout(location=0) out vec4 oC; void main(){ float r=length(gl_PointCoord-.5); oC=vec4(vC*smoothstep(.5,.1,r)*.9,0.); }` })); this.stars.frustumCulled = false; this.stars.renderOrder = 901; this.group.add(this.stars);
  }
  setCamera(cam: THREE.PerspectiveCamera) { (this.su.uIP.value as THREE.Matrix4).copy(cam.projectionMatrix).invert(); (this.su.uCW.value as THREE.Matrix3).setFromMatrix4(cam.matrixWorld); this.stars.visible = this.su.uStarI.value > 0.01; }
  /** Renders 1/24th of the dome per frame, then cross-fades to the finished map. */
  update(r: THREE.WebGLRenderer) {
    const all = this.first > 0; if (all) this.first--; const S = this.size, n = this.tiles; const y0 = Math.floor((S * this.tile) / n), y1 = Math.floor((S * (this.tile + 1)) / n);
    if (all) { this.cloud.run(r, this.rts[0]); this.cloud.run(r, this.rts[1]); this.tile = 0; }
    else { this.work.scissor.set(0, y0, S, y1 - y0); this.work.scissorTest = true; this.cloud.run(r, this.work); this.work.scissorTest = false; if (++this.tile >= n) { this.tile = 0; const t = this.rts[this.cur]; this.rts[this.cur] = this.work; this.work = t; this.cur = 1 - this.cur; } }
    // cur = older map (being faded out), 1-cur = newest
    this.su.tCA.value = this.rts[this.cur].texture; this.su.tCB.value = this.rts[1 - this.cur].texture; this.su.uMix.value = this.tile / n;
  }
}
/** Real 26 km of Alishan mountains (Tashan, Zhushan, Yushan range) around the walkable core. */
export function buildFar(w: WorldData, grid = 512): THREE.Mesh {
  const { n, size } = w.j.meta.far, H = w.far.slice(), st = size / (n - 1), nr = w.j.meta.near, cx = nr.x0 + 384, cz = nr.z0 + 384, g0 = Math.min(n, grid);
  const pos = new Float32Array(g0 * g0 * 3), nor = new Float32Array(g0 * g0 * 3);
  const warp = (t: number) => Math.sign(t) * Math.pow(Math.abs(t), 2.1); // concentrate vertices near the player
  const sample = (x: number, z: number) => { const u = Math.min(n - 1.001, Math.max(0, x / st + (n - 1) / 2)), v = Math.min(n - 1.001, Math.max(0, z / st + (n - 1) / 2)), i = u | 0, k = v | 0, a = u - i, b = v - k, o = k * n + i; return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + n] * (1 - a) + H[o + n + 1] * a) * b; };
  const near = (x: number, z: number) => { const m = nr, u = Math.min(m.n - 1.001, Math.max(0, x - m.x0)), v = Math.min(m.n - 1.001, Math.max(0, z - m.z0)); return w.near[(v | 0) * m.n + (u | 0)]; };
  for (let j = 0; j < g0; j++) for (let i = 0; i < g0; i++) {
    const x = cx * 0 + warp((i / (g0 - 1)) * 2 - 1) * size * 0.4999 + 15, z = warp((j / (g0 - 1)) * 2 - 1) * size * 0.4999 + 100; const d = Math.max(Math.abs(x - cx), Math.abs(z - cz)); let y = sample(x, z) + 9; const o = (j * g0 + i) * 3;
    if (d < 384) y = near(x, z) - 14 - 30 * Math.min(1, (384 - d) / 60); else if (d < 700) { const t = (d - 384) / 316, ex = near(Math.min(cx + 383, Math.max(cx - 383, x)), Math.min(cz + 383, Math.max(cz - 383, z))); y = (ex - 2 + 16 * Math.min(1, (d - 384) / 25)) * (1 - t) + y * t; }
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
  }
  const e = 30; for (let i = 0; i < g0 * g0; i++) { const x = pos[i * 3], z = pos[i * 3 + 2], a = sample(x - e, z) - sample(x + e, z), b = sample(x, z - e) - sample(x, z + e), l = Math.hypot(a, 2 * e, b); nor[i * 3] = a / l; nor[i * 3 + 1] = (2 * e) / l; nor[i * 3 + 2] = b / l; }
  const idx = new Uint32Array((g0 - 1) * (g0 - 1) * 6); let q = 0; for (let j = 0; j < g0 - 1; j++) for (let i = 0; i < g0 - 1; i++) { const a = j * g0 + i; idx[q++] = a; idx[q++] = a + g0; idx[q++] = a + 1; idx[q++] = a + 1; idx[q++] = a + g0; idx[q++] = a + g0 + 1; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: G, vertexShader: `${PREC}\nout vec3 vP,vN; void main(){ vP=position; vN=normal; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `${PREC}${GLOBALS}${NOISE}${SKY}` + /* glsl */`
in vec3 vP,vN; layout(location=0) out vec4 oC;
void main(){ vec3 n=normalize(vN); float dist=length(vP-cameraPosition); float cr=vnoise(vP.xz*.16)*.6+vnoise(vP.xz*.37+3.)*.4; float big=fbm(vP.xz*.0021);
  float fade=smoothstep(5000.,300.,dist); vec2 e=vec2(.8,0.); float h0=vnoise(vP.xz*.16),hx=vnoise((vP.xz+vec2(2.,0.))*.16),hz=vnoise((vP.xz+vec2(0.,2.))*.16); n=normalize(n+vec3(h0-hx,0.,h0-hz)*1.5*fade);
  float rock=smoothstep(.62,.45,normalize(vN).y+.12*(fbm(vP.xz*.006+vP.y*.004)-.5)); vec3 forest=mix(vec3(.022,.040,.014),vec3(.050,.075,.022),big)*(.45+.85*cr); forest=mix(forest,vec3(.06,.07,.028),smoothstep(.62,.75,fbm(vP.xz*.0009+7.))*.5); vec3 cliff=mix(vec3(.13,.12,.105),vec3(.21,.195,.17),fbm(vec2(vP.y*.03,dot(vP.xz,vec2(.004)))));
  vec3 a=mix(forest,cliff,rock); a=mix(a,vec3(.8,.84,.9),uSnow*smoothstep(.3,.8,normalize(vN).y)*.8); a*=mix(1.,.8,uWet);
  float nl=max(dot(n,uSunDir),0.); vec3 c=a*(uSunCol*uSunVis*nl/PI*mix(.75,1.,rock)+shIrr(n)*mix(.7,1.,cr)); oC=vec4(c,0.); }` }));
  m.frustumCulled = false; m.renderOrder = 800; m.matrixAutoUpdate = false; return m;
}
