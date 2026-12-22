import * as THREE from 'three';
import { G, makeMaterial } from '../core/materials';
import type { Quality } from '../core/pipeline';
import { LAYER, PREC } from '../shaders/common';
import { Batch, CELL, v3 } from './geo';
import { barkMaterial, leafMaterial, buildCedar, buildYoungCypress, buildBroadleaf, buildGiant, type TreeGeo } from './flora';
import { heightAt, maskAt, rngOf, type WorldData } from './data';

/** Growable instance buffers (iA, iB, iF) shared by the bark + leaf draw of one LOD. */
class InstSet {
  a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute; f: THREE.InstancedBufferAttribute; n = 0; geos: THREE.InstancedBufferGeometry[] = []; meshes: THREE.Mesh[] = [];
  constructor(public cap: number) { const mk = (s: number) => { const x = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s); x.setUsage(THREE.DynamicDrawUsage); return x; }; this.a = mk(4); this.b = mk(4); this.f = mk(2); }
  add(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, order = 0) { const q = new THREE.InstancedBufferGeometry(); q.index = g.index; for (const k of Object.keys(g.attributes)) q.setAttribute(k, g.attributes[k]); q.setAttribute('iA', this.a); q.setAttribute('iB', this.b); q.setAttribute('iF', this.f); q.instanceCount = 0; const x = new THREE.Mesh(q, m); x.frustumCulled = false; x.renderOrder = order; x.matrixAutoUpdate = false; parent.add(x); this.geos.push(q); this.meshes.push(x); return x; }
  push(x: number, y: number, z: number, hs: number, c: number, s: number, gs: number, sw: number, seed: number, fade: number) { if (this.n >= this.cap) return; const i = this.n++, A = this.a.array, B = this.b.array, F = this.f.array; A[i * 4] = x; A[i * 4 + 1] = y; A[i * 4 + 2] = z; A[i * 4 + 3] = hs; B[i * 4] = c; B[i * 4 + 1] = s; B[i * 4 + 2] = gs; B[i * 4 + 3] = sw; F[i * 2] = seed; F[i * 2 + 1] = fade; }
  commit() { for (const [t, s] of [[this.a, 4], [this.b, 4], [this.f, 2]] as const) { t.clearUpdateRanges(); if (this.n) { t.addUpdateRange(0, this.n * s); t.needsUpdate = true; } } for (const g of this.geos) g.instanceCount = this.n; for (const m of this.meshes) m.visible = this.n > 0; }
}
interface Variant { sp: number; ref: number; lod: [InstSet, InstSet]; sh: InstSet[]; row: number; geo: TreeGeo[] }
const VIEWS = 8;
export class Forest {
  group = new THREE.Group(); shadow = new THREE.Group(); vars: Variant[] = []; imp!: InstSet; impSh!: InstSet; private vOf: Uint8Array; private last = new THREE.Vector3(1e9, 0, 0); private lastF = new THREE.Vector3(); impTex!: THREE.WebGLRenderTarget;
  d0: number; d1: number; far: number;
  constructor(private w: WorldData, r: THREE.WebGLRenderer, q: Quality) {
    this.d0 = 26 * q.dist; this.d1 = 74 * q.dist; this.far = 480; const cap = [Math.ceil(420 * q.dist * q.dist + 60), Math.ceil(2600 * q.dist * q.dist + 200)];
    const bm = [barkMaterial('cedar', LAYER.cedar, true), barkMaterial('cypY', LAYER.cypress, true, { scale: 0.5 }), barkMaterial('broad', LAYER.bark, true, { scale: 0.75, moss: 1.15 })]; const lm = leafMaterial('leaf', true), lmB = leafMaterial('leafB', true, { trans: 0.95, rough: 0.5 });
    const defs: [number, number, (l: number) => TreeGeo][] = [[0, 28, (l) => buildCedar(1, l)], [0, 28, (l) => buildCedar(2, l)], [0, 28, (l) => buildCedar(3, l)], [1, 23, (l) => buildYoungCypress(1, l)], [2, 10.5, (l) => buildBroadleaf(1, l, [CELL.broadA], [0.95, 1, 0.9])], [2, 10.5, (l) => buildBroadleaf(2, l, [CELL.broadB, CELL.broadA], [1.02, 1.05, 0.85])], [2, 10.5, (l) => buildBroadleaf(3, l, [CELL.maple], [1.02, 1, 0.85])]];
    defs.forEach(([sp, ref, f], row) => { const g = [f(0), f(1)]; const lod = [0, 1].map((l) => { const s = new InstSet(sp === 0 ? cap[l] : Math.ceil(cap[l] * 0.5)); s.add(g[l].bark, bm[sp].lit, this.group, 100 + l); s.add(g[l].leaf, (sp === 2 ? lmB : lm).lit, this.group, 300 + l); return s; }) as [InstSet, InstSet]; const sh = [0, 1].map((c) => { const s = new InstSet(c ? 1200 : 260); s.add(g[1].bark, bm[sp].depth, this.shadow); s.add(g[1].leaf, (sp === 2 ? lmB : lm).depth, this.shadow); return s; }); this.vars.push({ sp, ref, lod, sh, row, geo: g }); });
    const t = w.trees; this.vOf = new Uint8Array(t.n); for (let i = 0; i < t.n; i++) { const k = t.r[i]; this.vOf[i] = t.s[i] === 0 ? Math.min(2, Math.floor(k * 3)) : t.s[i] === 1 ? 3 : 4 + Math.min(2, Math.floor(k * 3)); }
    this.bake(r, q); this.buildImpostor(q);
  }
  /** Renders every tree variant from 8 azimuths into an albedo + normal/AO atlas. */
  private bake(r: THREE.WebGLRenderer, q: Quality) {
    const cw = q.tex >= 1024 ? 128 : 64, ch = cw * 4, R = this.vars.length; const T = (this.impTex = new THREE.WebGLRenderTarget(cw * VIEWS, ch * R, { count: 2, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }));
    const mk = (leaf: boolean, layer = 0) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...G }, side: THREE.DoubleSide, vertexShader: `${PREC}\nin vec4 aW,aC; out vec2 vUv; out vec3 vN; out vec4 vC; out float vA; void main(){ vUv=uv; vN=normal; vC=aC; vA=aW.w; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
      fragmentShader: `${PREC}\nin vec2 vUv; in vec3 vN; in vec4 vC; in float vA; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; uniform sampler2D uFolC,uFolN; uniform sampler2DArray uTexC; void main(){ vec3 n=normalize(vN); vec3 c; float a=vA; ${leaf ? 'vec4 f=texture(uFolC,vUv); if(f.a<.3) discard; c=f.rgb*vC.rgb; a*=mix(.45,1.,texture(uFolN,vUv).b);' : `c=texture(uTexC,vec3(vUv*.62,${layer}.)).rgb*vC.rgb; c=mix(c,vec3(.05,.075,.02),smoothstep(.35,.8,vC.a)*.7); if(!gl_FrontFacing) n=-n;`} o0=vec4(sqrt(c*1.4),1.); o1=vec4(n*.5+.5,${leaf ? '1.' : '.0'}*.5+.5*a*.98); }` });
    const mats = { leaf: mk(true), 0: mk(false, LAYER.cedar), 1: mk(false, LAYER.cypress), 2: mk(false, LAYER.bark) } as Record<string | number, THREE.ShaderMaterial>; const cam = new THREE.OrthographicCamera(); const cc = new THREE.Color(); r.getClearColor(cc); const ca = r.getClearAlpha(); r.setClearColor(0x1c2a10, 0); r.setRenderTarget(T); r.clear();
    for (const v of this.vars) { const g = v.geo[0], sc = new THREE.Scene(); const a = new THREE.Mesh(g.bark, mats[v.sp]), b = new THREE.Mesh(g.leaf, mats.leaf); a.frustumCulled = b.frustumCulled = false; sc.add(a, b); const hw = g.height * 0.13 * (v.sp === 2 ? 2.9 : 1), hh = g.height * 1.04; cam.left = -hw; cam.right = hw; cam.bottom = -0.02 * g.height; cam.top = hh; cam.near = 0; cam.far = 80; cam.updateProjectionMatrix();
      for (let k = 0; k < VIEWS; k++) { const an = (k / VIEWS) * Math.PI * 2; cam.position.set(Math.sin(an) * 40, 0, Math.cos(an) * 40); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); T.viewport.set(k * cw, v.row * ch, cw, ch); T.scissor.copy(T.viewport); T.scissorTest = true; r.setRenderTarget(T); r.render(sc, cam); } }
    T.viewport.set(0, 0, T.width, T.height); T.scissorTest = false; T.scissor.set(0, 0, T.width, T.height); r.setRenderTarget(null); r.setClearColor(cc, ca);
  }
  private buildImpostor(q: Quality) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mat = (light: boolean) => makeMaterial({ name: 'impostor', side: THREE.DoubleSide, attrs: 'in vec4 iA,iB; in vec2 iF;', varyings: 'vec2 vUv; flat vec3 vR; flat vec2 vK; flat float vFade; float vH', uniforms: { tA: { value: this.impTex.textures[0] }, tN: { value: this.impTex.textures[1] } }, defines: { ROWS: `${this.vars.length}.` },
      // iA: xyz + height, iB: cos, sin, half width, row
      vs: /* glsl */`
  vec3 toC=${light ? 'uSunDir' : 'cameraPosition-iA.xyz'}; vec2 f=normalize(toC.xz+1e-4); vec2 rt=vec2(f.y,-f.x); float tilt=${light ? '0.' : 'clamp(toC.y/max(length(toC.xz),1.),-.5,.5)*.0'};
  wp=iA.xyz; wp.xz+=rt*position.x*iB.z; wp.y+=(position.y*1.06-.02)*iA.w; vec3 w=windOffset(wp,vec3(position.y*position.y*.55,0.,0.),iF.x); wp+=w; vec2 lf=vec2(iB.x*f.x+iB.y*f.y,-iB.y*f.x+iB.x*f.y); // to tree space
  float an=atan(lf.x,lf.y)/6.2831853*8.; an=mod(an+8.,8.); vK=vec2(floor(an),fract(an)); vUv=vec2(position.x*.5+.5,(position.y+iB.w)/ROWS); vR=vec3(iB.x,iB.y,iF.x); vFade=iF.y; wn=vec3(f.x,.3,f.y); vH=position.y;`,
      fsHead: 'uniform sampler2D tA,tN;',
      alphaFs: `float dn=ign(gl_FragCoord.xy+5.588238*mod(uFrame,32.)); if(vFade<1.&&(vFade>=0.?dn>vFade:dn<-vFade)) discard; float k=vK.x+(fract(dn*7.13+vR.z)<vK.y?1.:0.); k=mod(k,8.); vec2 uv=vec2((k+clamp(vUv.x,.01,.99))/8.,vUv.y); vec4 a=texture(tA,uv); if(a.a<${light ? '.35' : '.4'}) discard;`,
      fs: /* glsl */`vec4 nn=texture(tN,uv); vec3 n=nn.xyz*2.-1.; n=normalize(vec3(vR.x*n.x-vR.y*n.z,n.y,vR.y*n.x+vR.x*n.z)); vec3 c=a.rgb/max(a.a,.4); c=c*c/1.4; float leaf=smoothstep(.5,.52,nn.a); s.n=s.gn=n; s.alb=c*(1.+(fract(vR.z*7.7)-.5)*vec3(.34,.22,.2)); s.trans=.7*leaf; s.ao=mix(.55,1.,sat((nn.a-.5*leaf)*2.))*mix(.7,1.,vH); s.rough=.8; s.soft=.35;` });
    this.imp = new InstSet(Math.ceil(11000 * Math.min(1, q.dist * 1.1))); this.imp.add(g, mat(false).lit, this.group, 420); this.impSh = new InstSet(6000); this.impSh.add(g, mat(true).depth, this.shadow);
  }
  update(cam: THREE.PerspectiveCamera, force = false) {
    const f = new THREE.Vector3(); cam.getWorldDirection(f); if (!force && this.last.distanceToSquared(cam.position) < 0.02 && this.lastF.dot(f) > 0.99995) return; this.last.copy(cam.position); this.lastF.copy(f);
    const t = this.w.trees, cx = cam.position.x, cz = cam.position.z, hl = Math.hypot(f.x, f.z), fx = f.x / (hl || 1), fz = f.z / (hl || 1); const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * Math.hypot(1, cam.aspect)); const pitch = Math.abs(Math.asin(Math.max(-1, Math.min(1, f.y)))); const wide = pitch + half > 1.35; const cs = Math.cos(Math.min(Math.PI, half + pitch * 0.6 + 0.05));
    for (const v of this.vars) { v.lod[0].n = v.lod[1].n = 0; } this.imp.n = 0; const { d0, d1, far } = this, b0 = d0 * 0.14, b1 = d1 * 0.12, F2 = far * far;
    for (let i = 0; i < t.n; i++) {
      const dx = t.x[i] - cx, dz = t.z[i] - cz, d2 = dx * dx + dz * dz; if (d2 > F2) continue; const d = Math.sqrt(d2); if (!wide && d > 9 && dx * fx + dz * fz < cs * d - 5) continue; if (d > 260 && t.r[i] * 997 % 1 > 0.6) continue;
      const v = this.vars[this.vOf[i]], a = t.r[i] * 6.2831853 * 13.7, c = Math.cos(a), s = Math.sin(a), h = t.h[i], hs = h / v.ref, gs = t.g[i] * Math.sqrt(hs) * (0.75 + 0.25 * hs), y = t.y[i], sd = t.r[i];
      if (d < d0 + b0) v.lod[0].push(t.x[i], y, t.z[i], hs, c, s, gs, 1, sd, d < d0 ? 1 : 1 - (d - d0) / b0);
      if (d > d0 && d < d1 + b1) v.lod[1].push(t.x[i], y, t.z[i], hs, c, s, gs, 1, sd, d < d0 + b0 ? -(1 - (d - d0) / b0) : d > d1 ? 1 - (d - d1) / b1 : 1);
      if (d > d1) this.imp.push(t.x[i], y, t.z[i], h, c, s, h * 0.13 * (v.sp === 2 ? 2.9 : 1) * (gs / hs) , v.row, sd, d < d1 + b1 ? -(1 - (d - d1) / b1) : 1);
    }
    for (const v of this.vars) { v.lod[0].commit(); v.lod[1].commit(); } this.imp.commit();
  }
  cullShadow(ci: number, c: THREE.Vector3, half: number, dir: THREE.Vector3) {
    const t = this.w.trees, up = Math.max(0.12, dir.y), hx = dir.x / up, hz = dir.z / up; for (const v of this.vars) for (let k = 0; k < 2; k++) for (const m of v.sh[k].meshes) m.visible = k === ci; for (const m of this.impSh.meshes) m.visible = ci === 2;
    if (ci < 2) for (const v of this.vars) v.sh[ci].n = 0; else this.impSh.n = 0; const rad = half * 1.45 + 5;
    for (let i = 0; i < t.n; i++) { // capsule test along the light's ground projection of the tree height
      const h = t.h[i], ax = t.x[i] - c.x, az = t.z[i] - c.z, ex = -hx * (h + 6), ez = -hz * (h + 6), L = ex * ex + ez * ez; const k = L > 1e-3 ? Math.min(1, Math.max(0, -(ax * ex + az * ez) / L)) : 0, px = ax + ex * k, pz = az + ez * k; if (px * px + pz * pz > rad * rad) continue;
      const v = this.vars[this.vOf[i]], a = t.r[i] * 6.2831853 * 13.7, cc = Math.cos(a), ss = Math.sin(a), hs = h / v.ref, gs = t.g[i] * Math.sqrt(hs) * (0.75 + 0.25 * hs);
      if (ci < 2) v.sh[ci].push(t.x[i], t.y[i], t.z[i], hs, cc, ss, gs, 1, t.r[i], 1); else this.impSh.push(t.x[i], t.y[i], t.z[i], h, cc, ss, h * 0.13 * (v.sp === 2 ? 2.9 : 1) * (gs / hs), v.row, t.r[i], 1);
    }
    if (ci < 2) for (const v of this.vars) { v.sh[ci].commit(); } else this.impSh.commit();
  }
}
/** 38 individually grown ancient trees at their surveyed positions + relic stumps. */
export function buildGiants(w: WorldData, q: Quality) {
  const group = new THREE.Group(), shadow = new THREE.Group(); const b = barkMaterial('giant', LAYER.cypress, false, { scale: 0.55, giant: true, moss: 1.1 }), l = leafMaterial('giantLeaf', false); const gr = (x: number, z: number) => heightAt(w, x, z); const lods: { lod: THREE.LOD }[] = [];
  const mk = (g: { bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry | null }) => { const o = new THREE.Group(); const m = new THREE.Mesh(g.bark, b.lit); m.renderOrder = 90; o.add(m); if (g.leaf) { const k = new THREE.Mesh(g.leaf, l.lit); k.renderOrder = 310; o.add(k); } return o; };
  const mks = (g: { bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry | null }) => { const o = new THREE.Group(); o.add(new THREE.Mesh(g.bark, b.depth)); if (g.leaf) o.add(new THREE.Mesh(g.leaf, l.depth)); return o; };
  for (const g of w.j.giants) { const hi = buildGiant(g, q.dist >= 1 ? 1 : 0.75, gr), lo = buildGiant(g, 0.4, gr); const L = new THREE.LOD(); L.addLevel(mk(hi), 0); L.addLevel(mk(lo), 62 * q.dist, 0.06); L.position.set(g.x, g.y, g.z); L.updateMatrixWorld(true); group.add(L); lods.push({ lod: L }); const s = mks(lo); s.position.set(g.x, g.y, g.z); s.updateMatrixWorld(true); shadow.add(s); }
  // moss-covered stumps from the 1912-1945 logging era
  const r = rngOf(1912); const sg = Array.from({ length: 6 }, (_, i) => { const d = 1.5 + r() * 1.6; return { d, g: buildGiant({ no: 200 + i, x: 0, y: 0, z: 0, d, h: 26 }, 0.9, () => 0, 0.9 + r() * 1.3) }; }); let n = 0; const pts = w.j.paths.filter((p) => p.kind === 'deck' || p.kind === 'stone').flatMap((p) => p.p.filter((_, i) => i % 26 === 13));
  for (const p of pts) { if (r() < 0.35) continue; const a = r() * 6.283, d = 5 + r() * 9, x = p[0] + Math.cos(a) * d, z = p[2] + Math.sin(a) * d; const k = sg[Math.floor(r() * sg.length)]; if (nearPath(w, x, z) < k.d * 0.8 + 1.8 || maskAt(w, x, z, 0) > 0.05 || maskAt(w, x, z, 3) > 0.02 || w.j.giants.some((g) => Math.hypot(g.x - x, g.z - z) < g.d + 3) || w.j.stream.some((s) => Math.hypot(s[0] - x, s[2] - z) < 7) || w.j.polys.some((q2) => q2.p.some((c) => Math.hypot(c[0] - x, c[1] - z) < 6))) continue; const o = mk(k.g), s = mks(k.g); for (const e of [o, s]) { e.position.set(x, gr(x, z) - 0.15, z); e.rotation.y = a * 3; e.updateMatrixWorld(true); } group.add(o); shadow.add(s); n++; }
  return { group, shadow, update: (cam: THREE.Camera) => lods.forEach((x) => x.lod.update(cam)), stumps: n };
}
let PG: Map<number, [number, number, number][]> | null = null; const key = (x: number, z: number) => (Math.floor(x / 8) + 200) * 1000 + Math.floor(z / 8) + 200;
export function nearPath(w: WorldData, x: number, z: number) { if (!PG) { PG = new Map(); for (const p of w.j.paths) for (const q of p.p) { const k = key(q[0], q[2]); let a = PG.get(k); if (!a) PG.set(k, (a = [])); a.push([q[0], q[2], p.w / 2]); } } let m = 99; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of PG.get(key(x + i * 8, z + j * 8)) ?? []) m = Math.min(m, Math.hypot(c[0] - x, c[1] - z) - c[2]); return m; }

/** Ferns, nettles, grasses, saplings and stones streamed in 6 m cells around the player. */
export class Understory {
  group = new THREE.Group(); shadow = new THREE.Group(); private kinds: { set: InstSet; r: number; far: number }[] = []; private sh: InstSet; private cells = new Map<number, Float32Array>(); private last = new THREE.Vector3(1e9, 0, 0); private lf = new THREE.Vector3(); private pg: { x: number; z: number; d: number }[];
  constructor(private w: WorldData, private q: Quality) {
    const leaf = leafMaterial('under', true, { trans: 0.9, rough: 0.55, ground: true }); this.pg = w.j.giants.map((g) => ({ x: g.x, z: g.z, d: g.d }));
    const fern = (s: number, cell: number, n: number, seg: number) => { const r = rngOf(s), F = new Batch(); for (let k = 0; k < n; k++) { const a = (k / n) * 6.283 + r() * 0.5, e = v3(Math.cos(a), 0.75 + r() * 0.8, Math.sin(a)), L = 0.62 + 0.36 * r(), t = 0.78 + 0.4 * r(); F.card(v3(Math.cos(a) * 0.03, -0.02, Math.sin(a) * 0.03), e, v3(-Math.sin(a), 0, Math.cos(a)), L, L * (cell === CELL.fernA ? 0.34 : 0.27), cell, [0, 0.10, 0.03, 0.8], [t * 0.95, t * 0.9, t * 0.62, 0], { seg, droop: 1.35 + 0.5 * r() }); } return F.build(); };
    const tuft = (s: number, cs: number[], n: number, h: number, flat: number) => { const r = rngOf(s), F = new Batch(); for (let k = 0; k < n; k++) { const a = r() * 6.283, L = h * (0.7 + 0.6 * r()), t = 0.8 + 0.4 * r(), o = v3((r() - 0.5) * 0.45, -0.03, (r() - 0.5) * 0.45); const c = cs[Math.floor(r() * cs.length)]; if (r() < flat) { const y = h * (0.35 + 0.5 * r()); F.card(o.clone().add(v3(-Math.cos(a) * L * 0.6, y, -Math.sin(a) * L * 0.6)), v3(Math.cos(a), 0.12, Math.sin(a)), v3(-Math.sin(a), 0, Math.cos(a)), L * 1.3, L * 1.3, r() < 0.5 ? CELL.celandine : CELL.weed, [0, 0.03, 0.03, 0.8], [t * 1.6, t * 1.9, t * 1.1, 0]); } else F.card(o, v3(Math.cos(a) * 0.25, 1, Math.sin(a) * 0.25), v3(-Math.sin(a), 0, Math.cos(a)), L, L * 0.8, c, [0, 0.05, 0.04, 0.75], [t * 1.6, t * 1.9, t * 1.1, 0]); } return F.build(); };
    const k = q.ground, add = (g: THREE.BufferGeometry, cap: number, r: number, far: number) => { const set = new InstSet(Math.ceil(cap * k)); set.add(g, leaf.lit, this.group, 330); this.kinds.push({ set, r, far }); };
    add(fern(1, CELL.fernA, 13, 4), 1500, 0, 17); add(fern(2, CELL.fernB, 15, 4), 1000, 0, 17); add(fern(1, CELL.fernA, 9, 2), 5200, 16, 52); add(fern(2, CELL.fernB, 10, 2), 3800, 16, 52); add(tuft(3, [CELL.nettle1, CELL.nettle2], 9, 0.34, 0.45), 4200, 0, 21); add(tuft(4, [CELL.grass], 6, 0.36, 0.0), 2600, 0, 24); add(tuft(5, [CELL.nettle1, CELL.nettle2], 4, 0.42, 0.5), 5200, 20, 46); add(tuft(6, [CELL.shrub, CELL.broadB, CELL.nettle2], 9, 0.95, 0), 900, 0, 60);
    this.sh = new InstSet(1500); this.sh.add(fern(1, CELL.fernA, 6, 2), leaf.depth, this.shadow);
  }
  /** x,y,z,type,scale,rot,seed per plant; deterministic per cell. */
  private cell(i: number, j: number) {
    const k = (i + 500) * 2000 + j + 500; const c = this.cells.get(k); if (c) return c; const r = rngOf(k * 31 + 7), o: number[] = [], w = this.w, S = 6; const n = 118;
    for (let q = 0; q < n; q++) { const x = (i + r()) * S, z = (j + r()) * S, cov = maskAt(w, x, z, 1), op = maskAt(w, x, z, 2), a = r(), b = r(), s = r(); if (cov < 0.08) continue; const np = nearPath(w, x, z); if (np < 0.32) continue; if (this.pg.some((g) => (g.x - x) ** 2 + (g.z - z) ** 2 < (g.d * 0.62) ** 2)) continue; const cl = 0.5 + 0.5 * Math.sin(x * 0.42 + 3 * Math.sin(z * 0.23)) * Math.cos(z * 0.37 + 2 * Math.sin(x * 0.19)); let ty = -1; if (a < 0.20 * cov * (0.35 + 1.4 * cl)) ty = b < 0.62 ? 0 : 1; else if (a < 0.20 + 0.52 * cov * (1.2 - 0.7 * cl)) ty = 2; else if (a < 0.72 + 0.28 * cov * Math.min(1, op * 1.7)) ty = 3; else if (a > 0.985) ty = 4; if (ty < 0) continue; const y = heightAt(w, x, z); let sc = ty < 2 ? 0.75 + 0.85 * s : 0.7 + 0.7 * s; if (np < 1.1) sc *= 0.55 + 0.4 * np; o.push(x, y, z, ty, sc, b * 40, r()); }
    const f = new Float32Array(o); if (this.cells.size > 1600) this.cells.clear(); this.cells.set(k, f); return f;
  }
  update(cam: THREE.PerspectiveCamera, force = false) {
    const p = cam.position, f = new THREE.Vector3(); cam.getWorldDirection(f); if (!force && this.last.distanceToSquared(p) < 0.04 && this.lf.dot(f) > 0.9998) return; this.last.copy(p); this.lf.copy(f); for (const k of this.kinds) k.set.n = 0; this.sh.n = 0;
    const R = 60 * Math.min(1, 0.6 + this.q.ground * 0.4), S = 6, ci = Math.floor(p.x / S), cj = Math.floor(p.z / S), m = Math.ceil(R / S), hl = Math.hypot(f.x, f.z) || 1, fx = f.x / hl, fz = f.z / hl, keep = this.q.ground;
    for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
      const cx = (ci + i + 0.5) * S - p.x, cz = (cj + j + 0.5) * S - p.z, cd = Math.hypot(cx, cz); if (cd > R + 5) continue; if (cd > 9 && cx * fx + cz * fz < cd * 0.32 - 5) continue; const c = this.cell(ci + i, cj + j);
      for (let q = 0; q < c.length; q += 7) { const x = c[q], y = c[q + 1], z = c[q + 2], d = Math.hypot(x - p.x, z - p.z), ty = c[q + 3], sd = c[q + 6]; if (keep < 1 && sd > keep + 0.25) continue; const thin = d < 14 ? 1 : 1 - 0.55 * Math.min(1, (d - 14) / 40); if (sd * 0.98 > thin) continue; const co = Math.cos(c[q + 5]), si = Math.sin(c[q + 5]), sc = c[q + 4] * (1 + (1 - thin) * 0.6);
        for (const ki of ty === 0 ? [0, 2] : ty === 1 ? [1, 3] : ty === 2 ? [4, 6] : ty === 3 ? [5] : [7]) { const K = this.kinds[ki]; if (d < K.r - 0.01 || d > K.far) continue; const e = K.far - d, inn = d - K.r; const fade = e < 3 ? e / 3 : K.r > 0 && inn < 1.2 ? inn / 1.2 : 1; K.set.push(x, y, z, sc, co, si, sc, 1, sd, fade); }
        if (ty < 2 && d < 13) this.sh.push(x, y, z, sc, co, si, sc, 1, sd, 1); }
    }
    for (const k of this.kinds) k.set.commit(); this.sh.commit();
  }
  cullShadow(ci: number) { for (const m of this.sh.meshes) m.visible = ci === 0 && this.sh.n > 0; }
}
