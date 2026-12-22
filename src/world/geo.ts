// Small procedural geometry kit: every builder writes into a Batch, one draw call per batch.
import * as THREE from 'three';
export const CELL: Record<string, number> = { cedarA: 0, cedarB: 1, cypressA: 2, cypressB: 3, broadA: 4, broadB: 5, maple: 6, fernA: 7, fernB: 8, nettle1: 9, nettle2: 10, celandine: 11, weed: 12, grass: 13, shrub: 14, periwinkle: 15 };
export type V = THREE.Vector3; export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export class Batch {
  p: number[] = []; n: number[] = []; u: number[] = []; w: number[] = []; c: number[] = []; ix: number[] = [];
  get nv() { return this.p.length / 3; }
  vert(p: V, n: V, u: number, v: number, w: [number, number, number, number], c: [number, number, number, number]) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v); this.w.push(...w); this.c.push(...c); return this.nv - 1; }
  quad(a: number, b: number, c: number, d: number) { this.ix.push(a, b, c, a, c, d); }
  build() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('aW', new THREE.Float32BufferAttribute(this.w, 4)); const cb = new Float32Array(this.c); g.setAttribute('aC', new THREE.BufferAttribute(cb, 4)); g.setIndex(this.nv > 65535 ? new THREE.Uint32BufferAttribute(this.ix, 1) : new THREE.Uint16BufferAttribute(this.ix, 1)); g.computeBoundingSphere(); return g; }
  /** Generalised tube. radius(t, angle) in metres; uv in metres so bark density stays constant. */
  tube(path: V[], radius: (t: number, a: number) => number, seg: number, w: (t: number) => [number, number, number, number], col: (t: number, a: number) => [number, number, number, number], uvK = 1, capEnd = false) {
    const N = path.length, base = this.nv; const T = path.map((_, i) => path[Math.min(N - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize()); let U = Math.abs(T[0].y) > 0.8 ? v3(1, 0, 0) : v3(0, 1, 0); U.sub(T[0].clone().multiplyScalar(U.dot(T[0]))).normalize(); let len = 0; const rings: V[][] = []; const r0 = Math.max(0.02, radius(0, 0)); const circ = Math.max(1, Math.round((2 * Math.PI * r0) / uvK)) * uvK;
    const R: V[] = [], L: number[] = []; for (let i = 0; i < N; i++) { U.sub(T[i].clone().multiplyScalar(U.dot(T[i]))).normalize(); const B = T[i].clone().cross(U); if (i) len += path[i].distanceTo(path[i - 1]); L.push(len); const ring: V[] = []; for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI * 2, r = radius(i / (N - 1), k === seg ? 0 : a); ring.push(path[i].clone().addScaledVector(U, Math.cos(a) * r).addScaledVector(B, Math.sin(a) * r)); } rings.push(ring); R.push(U.clone()); }
    for (let i = 0; i < N; i++) for (let k = 0; k <= seg; k++) { const a = rings[Math.min(N - 1, i + 1)][k].clone().sub(rings[Math.max(0, i - 1)][k]), kk = k === seg ? 0 : k, b = rings[i][(kk + 1) % seg].clone().sub(rings[i][(kk - 1 + seg) % seg]), n = b.cross(a).normalize(); if (!isFinite(n.x) || n.lengthSq() < 0.1) n.copy(rings[i][k]).sub(path[i]).normalize(); this.vert(rings[i][k], n, (k / seg) * circ, L[i], w(i / (N - 1)), col(i / (N - 1), (k / seg) * Math.PI * 2)); }
    const S = seg + 1; for (let i = 0; i < N - 1; i++) for (let k = 0; k < seg; k++) { const a = base + i * S + k; this.quad(a, a + 1, a + S + 1, a + S); }
    if (capEnd) { const c = this.vert(path[N - 1], T[N - 1], 0.5, 0.5, w(1), col(1, 0)); const o = base + (N - 1) * S; for (let k = 0; k < seg; k++) this.ix.push(o + k, o + k + 1, c); }
  }
  /** Foliage card. Bends along its length; normals lean towards `sphere` for volumetric crown lighting. */
  card(o: V, dir: V, side: V, L: number, W: number, cell: number, w: [number, number, number, number], tint: [number, number, number, number], o2: { seg?: number; droop?: number; center?: V; lean?: number; flip?: boolean; tip?: number } = {}) {
    const seg = o2.seg ?? 1, d = dir.clone().normalize(), s = side.clone().sub(d.clone().multiplyScalar(side.dot(d))).normalize(), base = this.nv, cx = cell % 4, cy = cell >> 2; const p = o.clone(), st = L / seg; const nn = s.clone().cross(d).normalize();
    for (let i = 0; i <= seg; i++) { const t = i / seg; const N = nn.clone(); if (o2.center) N.lerp(p.clone().sub(o2.center).normalize(), o2.lean ?? 0.6).normalize(); const ww: [number, number, number, number] = [w[0], w[1], w[2] * (0.25 + 0.75 * t), w[3] * (0.62 + 0.38 * t)]; for (const k of [-1, 1]) { const q = p.clone().addScaledVector(s, (k * W) / 2), uu = ((o2.flip ? -k : k) * 0.492 + 0.5 + cx) / 4, vv = (1 - (t * 0.984 + 0.008) + cy) / 4; this.vert(q, N, uu, vv, ww, tint); } if (i < seg) { p.addScaledVector(d, st); if (o2.droop) { d.y -= o2.droop / seg; d.normalize(); nn.copy(s).cross(d).normalize(); } } }
    for (let i = 0; i < seg; i++) { const a = base + i * 2; this.quad(a, a + 1, a + 3, a + 2); }
  }
}
