// Man-made structures: every timber, plank and stone is an individual instanced box with fake bevels.
import * as THREE from 'three';
import { makeMaterial } from '../core/materials';
import { LAYER } from '../shaders/common';
import { v3, type V } from './geo';
import { heightAt, rngOf, type P3, type WorldData } from './data';
import { inside } from '../core/util';
export { inside };
const BOX = new THREE.BoxGeometry(1, 1, 1);
/** Chunked instanced boxes. Local X is the timber's length (wood grain follows it). */
export class Boxes {
  private cells = new Map<string, number[]>(); readonly mat;
  constructor() {
    this.mat = makeMaterial({ name: 'boxes', attrs: 'in vec3 bP; in vec4 bQ; in vec3 bS; in vec4 bC; in vec2 bM;', varyings: 'vec3 vL; flat vec3 vS; flat vec4 vC; flat vec2 vM; vec3 vLN; flat vec4 vQ',
      vsHead: 'vec3 qr(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }', vs: 'vec3 l=position*bS; wp=qr(bQ,l)+bP; wn=qr(bQ,normal); vL=l; vS=bS; vC=bC; vM=bM; vLN=normal; vQ=bQ;', fsHead: 'vec3 qr(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }',
      fs: /* glsl */`
  vec3 a=abs(vLN); vec2 uv=a.y>.5?vL.xz:(a.z>.5?vL.xy:vL.zy); float lay=vM.x; float seed=vM.y; float sc=lay==${LAYER.wood}.?.9:(lay==${LAYER.block}.?.55:(lay==${LAYER.stone}.?.5:.8));
  vec2 u; if(lay==${LAYER.plank}.) u=vec2(uv.x*.45+seed*3.7,fract(seed*5.3)*8.+.02+clamp(uv.y/ .16+.5,.06,.94)*.105); else if(lay==${LAYER.wood}.) u=vec2(uv.y*sc*1.6+seed*7.1,uv.x*sc*.6+seed*3.3); else u=uv*sc+vec2(seed*3.1,seed*1.7)*step(.001,vC.a);
  vec3 t=texture(uTexN,vec3(u,lay)).rgb, c=texture(uTexC,vec3(u,lay)).rgb; if(lay==${LAYER.wood}.) t.xy=vec2(1.-t.y,t.x);
  // rounded edges catch light
  vec3 e=vS*.5-abs(vL); vec3 bn=vLN; float bw=min(.012,min(vS.x,min(vS.y,vS.z))*.22); vec3 k=smoothstep(vec3(bw),vec3(0.),e)*(1.-a); bn=normalize(vLN+sign(vL)*k*.9); vec3 wn=normalize(qr(vQ,bn))*(gl_FrontFacing?1.:-1.);
  s.n=perturb(wn,vP,uv,t.xy,.9); float dirt=vnoise(vec3(vP.xz*1.7,vP.y))*.6+vnoise(vP.xz*7.)*.4; s.alb=c*vC.rgb*(.80+.4*fract(seed*13.7))*mix(1.,.72+.5*dirt,.6);
  float mo=smoothstep(.66,.98,dirt+s.gn.y*.16+vC.a*.32-.16)*step(.001,vC.a); if(mo>.0) s.alb=mix(s.alb,vec3(.050,.062,.022)*(.5+.9*vnoise(vec3(vP.xz*31.,vP.y*27.))),mo*.62);
  float wear=max(k.x,max(k.y,k.z)); s.alb*=1.+.35*wear*(1.-mo); s.ao=mix(.5,1.,smoothstep(.0,.5,t.b)); s.rough=mix(.72,.92,mo); s.porous=.75;` });
  }
  add(p: V, q: THREE.Quaternion, s: V, col: [number, number, number], moss: number, layer: number, seed: number) { const k = `${Math.floor(p.x / 28)},${Math.floor(p.z / 28)}`; let a = this.cells.get(k); if (!a) this.cells.set(k, (a = [])); a.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z, col[0], col[1], col[2], moss, layer, seed); }
  private X = v3(1, 0, 0);
  /** Timber between two points; `up` controls roll. */
  beam(a: V, b: V, h: number, w: number, col: [number, number, number], moss: number, layer: number, seed: number, up = v3(0, 1, 0)) { const d = b.clone().sub(a), L = d.length(); if (L < 1e-3) return; d.divideScalar(L); const z = d.clone().cross(up); if (z.lengthSq() < 1e-4) z.copy(d.clone().cross(this.X)); z.normalize(); const y = z.clone().cross(d); const m = new THREE.Matrix4().makeBasis(d, y, z); this.add(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromRotationMatrix(m), v3(L, h, w), col, moss, layer, seed); }
  box(c: V, size: V, yaw: number, col: [number, number, number], moss: number, layer: number, seed = 0.5) { this.add(c, new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), yaw), size, col, moss, layer, seed); }
  build(group: THREE.Object3D, shadow: THREE.Object3D) { let n = 0; for (const a of this.cells.values()) { const N = a.length / 16; n += N; const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(a), 16); const g = new THREE.InstancedBufferGeometry(); g.index = BOX.index; g.setAttribute('position', BOX.attributes.position); g.setAttribute('normal', BOX.attributes.normal); const at = (k: string, s: number, o: number) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, s, o)); at('bP', 3, 0); at('bQ', 4, 3); at('bS', 3, 7); at('bC', 4, 10); at('bM', 2, 14); g.instanceCount = N; const b = new THREE.Box3(); for (let i = 0; i < N; i++) b.expandByPoint(v3(a[i * 16], a[i * 16 + 1], a[i * 16 + 2])); g.boundingSphere = b.getBoundingSphere(new THREE.Sphere()); g.boundingSphere.radius += 3; for (const [m, p] of [[this.mat.lit, group], [this.mat.depth, shadow]] as const) { const x = new THREE.Mesh(g, m); x.matrixAutoUpdate = false; x.renderOrder = 50; p.add(x); } } return n; }
}
type C3 = [number, number, number];
export const WOODS: Record<string, C3> = { trail: [0.50, 0.44, 0.39], rail: [0.47, 0.41, 0.36], station: [0.62, 0.30, 0.21], dark: [0.42, 0.33, 0.27], pale: [1.15, 0.95, 0.7] };
const at = (p: P3[], i: number) => v3(...p[Math.max(0, Math.min(p.length - 1, i))]);
/** Boardwalk decking, stairs, stringers, posts and the X-braced railings from the path network. */
export function buildTrails(w: WorldData, B: Boxes) {
  const r = rngOf(36), gr = (x: number, z: number) => heightAt(w, x, z); const other = (name: string, x: number, z: number) => w.j.paths.some((q) => q.name !== name && q.kind !== 'stone' && q.p.some((c, i) => i % 2 === 0 && Math.hypot(c[0] - x, c[2] - z) < q.w * 0.5 - 0.1));
  const pf = w.j.polys.filter((q) => q.kind !== 'stone'); const inPoly = (x: number, z: number, y = -1e9) => pf.some((q) => q.y > y - 0.09 && inside(q.p, x, z));
  for (const P of w.j.paths) {
    const p = P.p; let s = 0; const cum = [0]; for (let i = 1; i < p.length; i++) { s += Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]); cum.push(s); } const total = s; const sample = (d: number) => { d = Math.max(0, Math.min(total, d)); let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / Math.max(1e-5, cum[i] - cum[i - 1]); const a = p[i - 1], b = p[i]; return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, i }; };
    const slopeAt = (d: number) => (sample(d + 0.7).y - sample(d - 0.7).y) / 1.4; const wood = P.kind === 'deck' || P.kind === 'promenade' || P.kind === 'cross' || P.kind === 'susp'; const col: C3 = P.kind === 'promenade' || P.kind === 'cross' ? [0.66, 0.50, 0.42] : WOODS.trail;
    const dirAt = (d: number) => { const a = sample(d - 0.45), b = sample(d + 0.45); return v3(b.x - a.x, 0, b.z - a.z).normalize(); };
    let d = 0, guard = 0; while (d < total && guard++ < 9000) {
      const sl = slopeAt(d), as = Math.abs(sl), D = dirAt(d), yaw = Math.atan2(D.x, D.z); // planks lie across the walk
      if (P.kind === 'arch') { d += 0.6; const q = sample(d); const y = q.y; B.box(v3(q.x, y - 0.09, q.z), v3(P.w, 0.18, 0.64), yaw, [0.80, 0.73, 0.62], 0.4, LAYER.block, r()); continue; }
      if (as > 0.115) { // stairs: constant riser, run from local slope
        const rise = 0.155, run = Math.min(1.1, rise / as), q = sample(d + run / 2), y = Math.max(sample(d).y, sample(d + run).y); if (inPoly(q.x, q.z, y)) { d += run; continue; }
        if (wood) { const np = 2; for (let k = 0; k < np; k++) { const e = sample(d + (run * (k + 0.5)) / np); B.box(v3(e.x, y - 0.03 + (r() - 0.5) * 0.004, e.z), v3(P.w - 0.16, 0.045, run / np - 0.012), yaw, col, 0.5, LAYER.plank, r()); } const e = sl > 0 ? sample(d + 0.03) : sample(d + run - 0.03); B.box(v3(e.x, y - 0.10, e.z), v3(P.w - 0.2, 0.12, 0.03), yaw, WOODS.dark, 0.4, LAYER.plank, r()); B.box(v3(e.x, y - 0.0055, e.z).addScaledVector(D, sl > 0 ? 0.02 : -0.02), v3(P.w - 0.34, 0.006, 0.045), yaw, [3.1, 3.0, 2.8], 0, LAYER.plank, 0.3); }
        else { const e = sample(d + run / 2); B.box(v3(e.x + (r() - 0.5) * 0.04, y - 0.12, e.z + (r() - 0.5) * 0.04), v3(P.w + (r() - 0.5) * 0.12, 0.24, run + 0.10), yaw + (r() - 0.5) * 0.03, [0.80, 0.77, 0.70], 0.62, LAYER.block, r()); }
        d += run;
      } else { const st = wood ? 0.142 : 0.62, q = sample(d + st / 2); const near = wood && P.kind !== 'promenade' && inPoly(q.x, q.z, q.y); const plat = P.name === 'station' && inPoly(q.x, q.z, q.y); if (!near && !plat) { const tilt = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), v3(-D.x * sl, 1, -D.z * sl).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), yaw + (wood ? (r() - 0.5) * 0.008 : (r() - 0.5) * 0.03)));
          if (wood) B.add(v3(q.x, q.y - 0.024 + (r() - 0.5) * 0.005, q.z), tilt, v3(P.w - (P.kind === 'susp' ? 0.1 : 0.02) + (r() - 0.5) * 0.015, 0.046, st - 0.011), col, 0.42, LAYER.plank, r());
          else for (let k = 0; k < 3; k++) { const o = (k - 1) * (P.w / 3) + (r() - 0.5) * 0.04; const X = v3(D.z, 0, -D.x); B.add(v3(q.x, q.y - 0.055 + (r() - 0.5) * 0.02, q.z).addScaledVector(X, o), tilt, v3(P.w / 3 - 0.03 - r() * 0.03, 0.14, st - 0.03 - r() * 0.03), [0.82, 0.79, 0.72], 0.55, LAYER.block, r()); } }
        d += st; }
    }
    if (wood && P.kind !== 'cross' && P.kind !== 'susp') for (let e = 0; e < total; e += 1.8) { const a = sample(e), b = sample(Math.min(total, e + 1.8)); const D = dirAt(e + 0.9), X = v3(D.z, 0, -D.x); for (const sd of [-1, 1]) { const o = sd * (P.w / 2 - 0.16), pa = v3(a.x, a.y - 0.17, a.z).addScaledVector(X, o), pb = v3(b.x, b.y - 0.17, b.z).addScaledVector(X, o); if (inPoly(a.x, a.z, a.y)) continue; B.beam(pa, pb, 0.2, 0.09, WOODS.dark, 0.6, LAYER.wood, r()); const g = gr(pa.x, pa.z); if (pa.y - g > 0.12) B.beam(v3(pa.x, g - 0.35, pa.z), v3(pa.x, pa.y, pa.z), 0.14, 0.14, WOODS.dark, 0.8, LAYER.wood, r(), v3(1, 0, 0)); if (pa.y - g > 1.2 && sd > 0) { const g2 = gr(a.x - X.x * o, a.z - X.z * o); B.beam(v3(pa.x, g + 0.15, pa.z), v3(a.x - X.x * o, Math.max(g2, a.y - 0.4), a.z - X.z * o), 0.10, 0.06, WOODS.dark, 0.6, LAYER.wood, r()); } } }
  }
  for (const R of w.j.railings) railing(B, R.p.map((q) => v3(q[0], q[1], q[2])), R.kind, r); void other; void at;
}
/** Alishan's signature railing: square posts, heavy cap rail and diagonal braces between two rails. */
export function railing(B: Boxes, pts: V[], kind: string, r: () => number, bay = 1.75) {
  if (pts.length < 2) return; const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1])); const L = cum[cum.length - 1]; if (L < 0.5) return; const n = Math.max(1, Math.round(L / bay)); const P = (d: number) => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; return pts[i - 1].clone().lerp(pts[i], (d - cum[i - 1]) / Math.max(1e-5, cum[i] - cum[i - 1])); };
  const st = kind === 'station' || kind === 'promenade'; const c: C3 = st ? WOODS.station : WOODS.rail; const up = (v: V, h: number) => v.clone().add(v3(0, h, 0)); const H = 1.06; let a = P(0);
  if (kind === 'arch') { for (let i = 0; i <= n; i++) { const e = P((L * i) / n); B.box(up(e, 0.42), v3(0.24, 0.92, 0.24), 0, [0.80, 0.73, 0.62], 0.5, LAYER.block, r()); if (i) { B.beam(up(a, 0.74), up(e, 0.74), 0.16, 0.18, [0.80, 0.73, 0.62], 0.5, LAYER.block, r()); B.beam(up(a, 0.34), up(e, 0.34), 0.12, 0.14, [0.80, 0.73, 0.62], 0.5, LAYER.block, r()); } a = e; } return; }
  if (kind === 'susp') { for (let i = 0; i <= n * 2; i++) { const e = P((L * i) / n / 2); B.beam(e, up(e, 1.15), 0.035, 0.035, [0.55, 0.95, 0.72], 0, LAYER.plank, 0.2, v3(1, 0, 0)); if (i) for (const h of [0.12, 0.45, 0.8, 1.15]) B.beam(up(a, h), up(e, h), 0.03, 0.03, [0.55, 0.95, 0.72], 0, LAYER.plank, 0.2); a = e; } return; }
  for (let i = 0; i <= n; i++) {
    const e = P((L * i) / n); B.beam(up(e, -0.24), up(e, H + 0.10), 0.115, 0.115, c, 0.5, LAYER.wood, r(), v3(1, 0, 0)); B.box(up(e, H + 0.115), v3(0.145, 0.035, 0.145), 0, c, 0.55, LAYER.wood, r());
    if (i) { B.beam(up(a, H), up(e, H), 0.075, 0.135, c, 0.55, LAYER.wood, r()); B.beam(up(a, H - 0.15), up(e, H - 0.15), 0.07, 0.05, c, 0.35, LAYER.wood, r()); B.beam(up(a, 0.17), up(e, 0.17), 0.09, 0.055, c, 0.45, LAYER.wood, r());
      const m = a.clone().lerp(e, 0.5); const bot = (v: V) => up(v, 0.21), top = (v: V) => up(v, H - 0.18); B.beam(bot(a), top(m), 0.07, 0.04, c, 0.35, LAYER.wood, r()); B.beam(top(m), bot(e), 0.07, 0.04, c, 0.35, LAYER.wood, r()); if (st) { B.beam(top(a), bot(m), 0.07, 0.038, c, 0.3, LAYER.wood, r()); B.beam(bot(m), top(e), 0.07, 0.038, c, 0.3, LAYER.wood, r()); } else B.beam(bot(m), top(m), 0.06, 0.045, c, 0.35, LAYER.wood, r(), v3(1, 0, 0)); }
    a = e;
  }
}
