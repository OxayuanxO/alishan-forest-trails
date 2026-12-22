// CPU sky model: single scattering + isotropic multiple-scattering approximation (Hillaire 2020 style),
// baked into a small sky-view LUT. Runs in ~2 ms, so there is no GPU read-back for ambient light.
import * as THREE from 'three';
const RG = 6360, RT = 6460, H0 = 2.14;                      // km; Shenmu Station sits at 2138 m
const RAY = [5.802e-3, 13.558e-3, 33.1e-3], OZO = [0.65e-3, 1.881e-3, 0.085e-3];
export const LUT_W = 128, LUT_H = 64;
const TW = 64, TH = 32;
type V3 = [number, number, number];

export class Atmosphere {
  readonly texture: THREE.DataTexture;
  private data = new Uint16Array(LUT_W * LUT_H * 4);
  readonly lin = new Float32Array(LUT_W * LUT_H * 3);
  private trans = new Float32Array(TW * TH * 3);
  private mieKey = -1;
  mie = 1;
  sh: THREE.Vector3[] = Array.from({ length: 9 }, () => new THREE.Vector3());
  constructor() {
    this.texture = new THREE.DataTexture(this.data, LUT_W, LUT_H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.wrapS = THREE.RepeatWrapping; this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter; this.texture.generateMipmaps = false;
  }
  private setMie(m: number) {
    if (Math.abs(m - this.mieKey) < 0.02) return; this.mieKey = m;
    for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
      const r = RG + 0.02 + (j / (TH - 1)) ** 2 * (RT - RG - 0.03), mu = -0.25 + 1.25 * (i / (TW - 1));
      const b = r * mu, disc = b * b - r * r + RT * RT, dmax = -b + Math.sqrt(disc);
      let dr = 0, dm = 0, dz = 0; const N = 40, dt = dmax / N;
      for (let k = 0; k < N; k++) { const t = (k + 0.5) * dt, h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG); dr += Math.exp(-h / 8) * dt; dm += Math.exp(-h / 1.2) * dt; dz += Math.max(0, 1 - Math.abs(h - 25) / 15) * dt; }
      const o = (j * TW + i) * 3; for (let c = 0; c < 3; c++) this.trans[o + c] = Math.exp(-(RAY[c] * dr + 4.4e-3 * m * dm + OZO[c] * dz));
    }
  }
  /** Transmittance towards a body with zenith cosine mu from altitude h (km), with soft planet shadow. */
  T(h: number, mu: number, out: V3) {
    const r = RG + h, hor = -Math.sqrt(Math.max(0, 1 - (RG / r) ** 2)), vis = Math.min(1, Math.max(0, (mu - hor + 0.006) / 0.012));
    const y = Math.sqrt(Math.min(1, Math.max(0, h / (RT - RG)))) * (TH - 1), x = Math.min(1, Math.max(0, (mu + 0.25) / 1.25)) * (TW - 1);
    const i = Math.min(TW - 2, x | 0), j = Math.min(TH - 2, y | 0), a = x - i, b = y - j, o = (j * TW + i) * 3, T = this.trans;
    for (let c = 0; c < 3; c++) out[c] = vis * ((T[o + c] * (1 - a) + T[o + 3 + c] * a) * (1 - b) + (T[o + TW * 3 + c] * (1 - a) + T[o + TW * 3 + 3 + c] * a) * b);
    return out;
  }
  private tmp: V3 = [0, 0, 0];
  radiance(dx: number, dy: number, dz: number, s: { x: number; y: number; z: number }, E: number, steps: number, out: V3) {
    const r0 = RG + H0, b = r0 * dy, cg = b * b - r0 * r0 + RG * RG, ground = dy < 0 && cg > 0;
    const L = ground ? -b - Math.sqrt(cg) : -b + Math.sqrt(b * b - r0 * r0 + RT * RT);
    const cs = dx * s.x + dy * s.y + dz * s.z, pr = 0.0596831 * (1 + cs * cs), g = 0.8;
    const pm = 0.1193662 * ((1 - g * g) * (1 + cs * cs)) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * cs, 1.5));
    let ar = 0, ag = 0, ab = 0, tr = 1, tg = 1, tb = 1, tp = 0; const T = this.tmp, m = this.mie;
    for (let k = 0; k < steps; k++) {
      const t1 = L * ((k + 1) / steps) ** 2, dt = t1 - tp, t = tp + dt * 0.5; tp = t1;
      const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * dy), h = Math.max(0, r - RG), mu = (r0 * s.y + t * cs) / r;
      this.T(h, mu, T); const er = Math.exp(-h / 8), em = Math.exp(-h / 1.2) * m, oz = Math.max(0, 1 - Math.abs(h - 25) / 15);
      const ms = 0.32 * Math.exp(-h / 14) * smooth(-0.14, 0.45, mu) + 0.0025 * smooth(-0.32, 0.0, mu); // multiple scattering fit
      for (let c = 0; c < 3; c++) {
        const sr = RAY[c] * er, sm = 3.996e-3 * em, ex = sr + 4.4e-3 * em + OZO[c] * oz, st = Math.exp(-ex * dt);
        const S = (T[c] * (sr * pr + sm * pm) + ms * (sr + sm) * 0.0796 * (c === 2 ? 1.05 : 1)) / Math.max(ex, 1e-7);
        if (c === 0) { ar += tr * S * (1 - st); tr *= st; } else if (c === 1) { ag += tg * S * (1 - st); tg *= st; } else { ab += tb * S * (1 - st); tb *= st; }
      }
    }
    if (ground) { const q = 0.03 * Math.max(0, s.y); this.T(0, s.y, T); ar += tr * T[0] * q * 0.6; ag += tg * T[1] * q; ab += tb * T[2] * q * 0.7; }
    out[0] = ar * E; out[1] = ag * E; out[2] = ab * E; return out;
  }
  private job: { s: THREE.Vector3; e: number; m: THREE.Vector3; me: number; ov: number; oc: V3; j: number; sh: number[][]; ws: number } | null = null;
  get busy() { return this.job !== null; }
  /** Queue a LUT rebuild. `ov` (0..1) blends the dome towards an overcast deck of radiance `oc`. */
  begin(sunDir: THREE.Vector3, sunE: number, moonDir: THREE.Vector3, moonE: number, mie: number, ov = 0, oc: V3 = [0, 0, 0]) {
    this.mie = mie; this.setMie(mie); this.job = { s: sunDir.clone(), e: sunE, m: moonDir.clone(), me: moonE, ov, oc: [...oc], j: 0, sh: Array.from({ length: 9 }, () => [0, 0, 0]), ws: 0 };
  }
  /** Process some rows; publishes texture + SH once the whole dome is ready. */
  step(rows = LUT_H): boolean {
    const J = this.job; if (!J) return false; const a: V3 = [0, 0, 0], b: V3 = [0, 0, 0], sh = J.sh, end = Math.min(LUT_H, J.j + rows);
    for (let j = J.j; j < end; j++) {
      const v = (j + 0.5) / LUT_H * 2 - 1, el = Math.sign(v) * v * v * Math.PI / 2, y = Math.sin(el), c = Math.cos(el), dw = c * Math.abs(v), oy = (1 + 2 * Math.max(0, y)) / 2.33;
      for (let i = 0; i < LUT_W; i++) {
        const az = i / LUT_W * 2 * Math.PI, x = Math.cos(az) * c, z = Math.sin(az) * c, o = j * LUT_W + i;
        if (J.e > 1e-4) this.radiance(x, y, z, J.s, J.e, 14, a); else a[0] = a[1] = a[2] = 0;
        if (J.me > 1e-6) { this.radiance(x, y, z, J.m, J.me, 6, b); a[0] += b[0]; a[1] += b[1]; a[2] += b[2]; }
        a[0] += 0.00052; a[1] += 0.00069; a[2] += 0.00096;             // airglow + starlight floor
        for (let k = 0; k < 3; k++) { a[k] += (J.oc[k] * oy - a[k]) * J.ov; this.data[o * 4 + k] = THREE.DataUtils.toHalfFloat(Math.min(a[k], 60000)); this.lin[o * 3 + k] = a[k]; }
        this.data[o * 4 + 3] = 15360;
        if (i & 1 || y < 0) continue;
        const B = [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
        for (let q = 0; q < 9; q++) for (let k = 0; k < 3; k++) sh[q][k] += a[k] * B[q] * dw; J.ws += dw;
      }
    }
    J.j = end; if (end < LUT_H) return false;
    const n = 2 * Math.PI / J.ws; for (let q = 0; q < 9; q++) this.sh[q].set(sh[q][0] * n, sh[q][1] * n, sh[q][2] * n);
    this.texture.needsUpdate = true; this.job = null; return true;
  }
  sunColor(mu: number, out: THREE.Color) { const t: V3 = [0, 0, 0]; this.T(H0, mu, t); return out.setRGB(t[0], t[1], t[2]); }
}
function smooth(a: number, b: number, x: number) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
