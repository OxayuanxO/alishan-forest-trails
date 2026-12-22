import * as THREE from 'three';
import { G, makeMaterial } from '../core/materials';
import type { WorldData } from './data';
/** Near terrain: 24x24 chunks of 32 m, four grid LODs, displaced in the vertex shader from the 1 m height map. */
export class Terrain {
  group = new THREE.Group(); shadow = new THREE.Group(); private lods: { mesh: THREE.InstancedMesh; sh: THREE.InstancedMesh; seg: number }[] = []; private bb: { c: THREE.Vector3; r: number; x: number; z: number }[] = [];
  constructor(private w: WorldData, private dist: number) {
    const m = w.j.meta.near; const { lit, depth } = makeMaterial({
      name: 'terrain', attrs: 'in float skirt;', vsHead: 'uniform sampler2D uHeight; uniform vec2 uHRange; float H(vec2 p){ return uHRange.x+textureLod(uHeight,(p-uRect.xy)*uRect.zw,0.).r*uHRange.y; }',
      vs: 'wp=(instanceMatrix*vec4(position,1.)).xyz; wp.y=H(wp.xz)-skirt*1.2; float e=1.; wn=normalize(vec3(H(wp.xz-vec2(e,0.))-H(wp.xz+vec2(e,0.)),2.*e,H(wp.xz-vec2(0.,e))-H(wp.xz+vec2(0.,e))));',
      fsHead: 'uniform sampler2D uHeight; uniform vec2 uHRange; float H(vec2 p){ return uHRange.x+texture(uHeight,(p-uRect.xy)*uRect.zw).r*uHRange.y; }',
      fs: /* glsl */`
  float e=.75; vec3 gn=normalize(vec3(H(vP.xz-vec2(e,0.))-H(vP.xz+vec2(e,0.)),2.*e,H(vP.xz-vec2(0.,e))-H(vP.xz+vec2(0.,e)))); s.gn=gn; float dist=length(cameraPosition-vP);
  vec4 m=texture(uMask,(vP.xz-uRect.xy)*uRect.zw); m.a*=smoothstep(.90,.965,gn.y); float n1=fbm(vP.xz*.35), n2=vnoise(vP.xz*1.7), n3=fbm(vP.xz*.045+5.);
  // candidate layers: litter, moss, grass, dirt, gravel, rock
  float w[6]; w[3]=m.r*1.15+.10; w[1]=m.g*(.75+.7*n1)*smoothstep(.25,.7,n3+.22); w[2]=m.g*m.b*2.1*smoothstep(.3,.6,n1)+m.g*.35*n2; w[0]=.62+.35*(1.-m.g)-.5*m.r; w[4]=m.a*3.4; w[5]=smoothstep(.66,.44,gn.y+.14*(n1-.5))*2.2*(1.-m.a);
  float s1=.62,s2=.171; vec2 uv=vP.xz; vec3 col=vec3(0.); vec2 nn=vec2(0.); float hh=0.,tot=0.; float hs[6]; float best=0.;
  vec3 cc[6]; vec3 nr[6]; vec2 dx=dFdx(uv), dy=dFdy(uv);
  for(int i=0;i<6;i++){ if(w[i]<.04){ hs[i]=-1.; continue; } float sc=i==4?.36:(i==5?.35:s1); vec2 q=uv*sc+float(i)*.37; vec3 t=textureGrad(uTexN,vec3(q,float(i)),dx*sc,dy*sc).rgb; vec3 c=textureGrad(uTexC,vec3(q,float(i)),dx*sc,dy*sc).rgb; vec2 q2=mat2(.8,.6,-.6,.8)*uv*s2+.21; vec3 c2=textureGrad(uTexC,vec3(q2,float(i)),dx*s2,dy*s2).rgb; if(i!=4) c=c*mix(1.,2.*dot(c2,vec3(.33))/max(dot(c2,vec3(.33))+.10,.01),.45); cc[i]=mix(c,c2,smoothstep(10.,45.,dist)*.6); nr[i]=t; hs[i]=w[i]*(.45+t.b); best=max(best,hs[i]); }
  for(int i=0;i<6;i++){ if(hs[i]<0.) continue; float k=max(hs[i]-best+.22,0.); col+=cc[i]*k; nn+=(nr[i].xy*2.-1.)*k*(i==4?1.3:1.); hh+=nr[i].b*k; tot+=k; }
  col/=tot; col*=mix(1.,.62,smoothstep(.66,.44,gn.y)*(1.-m.a)); nn/=tot; hh/=tot; float gv=m.a>.5?1.:0.; col*=mix(vec3(1.),vec3(.46,.445,.43),smoothstep(.3,.6,m.a)); nn*=mix(1.15,.35,smoothstep(12.,60.,dist));
  s.n=normalize(vec3(gn.x/gn.y+nn.x*1.,1.,gn.z/gn.y-nn.y*1.)); s.alb=col*(.78+.44*n3)*mix(1.,.78,smoothstep(0.,.5,m.g)*(1.-m.b)); s.ao=mix(.42,1.,smoothstep(.05,.75,hh))*mix(1.,.82,m.g); s.rough=.93-.12*hh*gv; s.porous=1.; s.soft=.13;`,
    });
    lit.side = THREE.FrontSide; const N = m.n;
    for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) { const x = m.x0 + i * 32, z = m.z0 + j * 32; let lo = 1e9, hi = -1e9; for (let b = 0; b <= 32; b += 4) for (let a = 0; a <= 32; a += 4) { const h = w.near[Math.min(N - 1, j * 32 + b) * N + Math.min(N - 1, i * 32 + a)]; lo = Math.min(lo, h); hi = Math.max(hi, h); } this.bb.push({ c: new THREE.Vector3(x + 16, (lo + hi) / 2, z + 16), r: Math.hypot(23, (hi - lo) / 2 + 2), x, z }); }
    for (const seg of [32, 16, 8, 4]) { const g = grid(seg); const mk = (mt: THREE.Material) => { const im = new THREE.InstancedMesh(g, mt, 576); im.frustumCulled = false; im.count = 0; return im; }; const mesh = mk(lit), sh = mk(depth); mesh.renderOrder = 500; this.group.add(mesh); this.shadow.add(sh); this.lods.push({ mesh, sh, seg }); }
  }
  private fr = new THREE.Frustum(); private sp = new THREE.Sphere(); private M = new THREE.Matrix4();
  update(cam: THREE.PerspectiveCamera, vp: THREE.Matrix4) {
    this.fr.setFromProjectionMatrix(vp); const n = [0, 0, 0, 0]; for (const b of this.bb) { this.sp.set(b.c, b.r); if (!this.fr.intersectsSphere(this.sp)) continue; const d = Math.max(0, cam.position.distanceTo(b.c) - 22) / this.dist, l = d < 26 ? 0 : d < 62 ? 1 : d < 150 ? 2 : 3; this.lods[l].mesh.setMatrixAt(n[l]++, this.M.makeTranslation(b.x, 0, b.z)); }
    this.lods.forEach((l, i) => { l.mesh.count = n[i]; l.mesh.visible = n[i] > 0; l.mesh.instanceMatrix.needsUpdate = true; });
  }
  cullShadow(i: number, c: THREE.Vector3, half: number) { const l = i === 0 ? 0 : i === 1 ? 1 : 2; let n = 0; this.lods.forEach((x) => (x.sh.count = 0)); const L = this.lods[l].sh; for (const b of this.bb) if (Math.abs(b.c.x - c.x) < half * 1.5 + 40 && Math.abs(b.c.z - c.z) < half * 1.5 + 40) L.setMatrixAt(n++, this.M.makeTranslation(b.x, 0, b.z)); L.count = n; L.instanceMatrix.needsUpdate = true; }
}
function grid(seg: number) { // unit = 32 m with a skirt ring
  const p: number[] = [], s: number[] = [], ix: number[] = [], st = 32 / seg, W = seg + 3; for (let j = -1; j <= seg + 1; j++) for (let i = -1; i <= seg + 1; i++) { const a = Math.min(seg, Math.max(0, i)), b = Math.min(seg, Math.max(0, j)); p.push(a * st, 0, b * st); s.push(a !== i || b !== j ? 1 : 0); }
  for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i; ix.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('skirt', new THREE.Float32BufferAttribute(s, 1)); g.setIndex(ix); return g;
}
void G;
