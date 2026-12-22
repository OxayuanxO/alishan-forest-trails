// Time of day, celestial light and weather: one state vector that everything else reads.
import * as THREE from 'three';
import { G } from '../core/materials';
import { sun, moon, starMatrix, fromLocal, toLocal } from '../core/astro';
import type { Sky } from '../world/sky';
import type { Pipeline } from '../core/pipeline';
export interface WState { cover: number; dense: number; cirrus: number; haze: number; mist: number; mistH: number; patch: number; rain: number; snow: number; wind: number; sea: number; mie: number; storm: number; sat: number }
const S = (o: Partial<WState>): WState => ({ cover: 0.2, dense: 1, cirrus: 0.35, haze: 0.00022, mist: 0.0007, mistH: 9, patch: 0.7, rain: 0, snow: 0, wind: 0.25, sea: 0, mie: 1, storm: 0, sat: 1, ...o });
export const WEATHERS = {
  clear: S({ cover: 0.14, cirrus: 0.45 }), partly: S({ cover: 0.46, mist: 0.0016, wind: 0.35 }), overcast: S({ cover: 0.88, dense: 1.1, cirrus: 0, haze: 0.0004, mist: 0.0032, mistH: 14, mie: 1.6, sat: 0.94 }),
  fog: S({ cover: 0.72, cirrus: 0.1, haze: 0.0012, mist: 0.034, mistH: 24, patch: 0.75, wind: 0.14, mie: 2.4, sat: 0.9 }), drizzle: S({ cover: 0.92, dense: 1.1, cirrus: 0, haze: 0.0011, mist: 0.013, mistH: 22, rain: 0.28, wind: 0.2, mie: 2, sat: 0.92 }),
  rain: S({ cover: 1, dense: 1.35, cirrus: 0, haze: 0.0017, mist: 0.0095, mistH: 26, rain: 0.8, wind: 0.5, mie: 2, sat: 0.9 }), storm: S({ cover: 1, dense: 1.7, cirrus: 0, haze: 0.0022, mist: 0.008, mistH: 28, rain: 1, wind: 1, mie: 2, storm: 1, sat: 0.86 }),
  snow: S({ cover: 0.93, cirrus: 0, haze: 0.0014, mist: 0.006, mistH: 24, snow: 1, wind: 0.22, mie: 1.8, sat: 0.92 }), sea: S({ cover: 0.10, cirrus: 0.75, haze: 0.00018, mist: 0.0022, mistH: 7, sea: 1, mie: 1.3, wind: 0.2 }),
};
export type WKey = keyof typeof WEATHERS; export type WMode = WKey | 'auto' | 'live';
const SUN_E = 20;
export class Sim {
  ms: number; speed = 1; mode: WMode = 'auto'; key: WKey = 'clear'; cur: WState = { ...WEATHERS.clear }; wet = 0; snowG = 0; sunDir = new THREE.Vector3(); moonDir = new THREE.Vector3(); moonLit = 0; sunAlt = 0; night = 0; lightE = 0; flash = 0; flashT = 0; flashSeq: number[] = []; onThunder: (delay: number, power: number) => void = () => {}; onChange: () => void = () => {};
  liveInfo: { temp: number; hum: number; code: number } | null = null; followClock = false; private autoT = 0; private cloudT = 0; private nextL = 6; private dirty = 99; private lastSun = new THREE.Vector3(); private lastCover = -1; private jumped = true; private jumpT = 0;
  constructor(private sky: Sky, private pipe: Pipeline, ms: number) { this.ms = ms; this.solve(); this.refresh(true); }
  get local() { return toLocal(this.ms); }
  setHours(h: number) { const l = this.local; this.ms = fromLocal(l.year, l.doy, h); this.followClock = false; this.jumped = true; }
  setDoy(d: number) { const l = this.local; this.ms = fromLocal(l.year, d, l.hours); this.followClock = false; this.jumped = true; }
  setNow() { this.ms = Date.now(); this.followClock = true; this.speed = 1; this.jumped = true; }
  setMode(m: WMode) { this.mode = m; if (m === 'auto') { this.autoT = 0; this.key = this.pick(); } else if (m === 'live') void this.fetchLive(); else this.key = m; this.onChange(); }
  /** Instantly settle on a weather state (used at load and for photo presets). */
  snap(m: WKey) { this.mode = m; this.key = m; this.cur = { ...WEATHERS[m] }; this.wet = this.cur.rain > 0 ? 1 : m === 'fog' ? 0.55 : 0; this.snowG = this.cur.snow > 0 ? 0.85 : 0; this.solve(); this.refresh(true); }
  /** Typical Alishan day: clear dawn, cloud building at noon, fog and showers in the afternoon, sea of clouds at dusk. */
  private pick(): WKey { const l = this.local, h = l.hours, wetSeason = l.doy > 120 && l.doy < 275, r = Math.random(); const t: [WKey, number][] = h < 5 ? [['clear', 5], ['partly', 2], ['fog', 1]] : h < 10 ? [['clear', 6], ['sea', 2], ['partly', 3]] : h < 13 ? [['partly', 6], ['clear', 2], ['overcast', 2]] : h < 16.5 ? [['fog', 4], ['drizzle', wetSeason ? 3 : 1], ['rain', wetSeason ? 3 : 0.7], ['storm', wetSeason ? 1.3 : 0], ['overcast', 2], ['partly', 2]] : h < 19 ? [['sea', 5], ['partly', 3], ['fog', 2]] : [['clear', 4], ['partly', 3], ['fog', 2]]; if (l.doy < 45 || l.doy > 350) t.push(['snow', 0.35]); let s = t.reduce((a, b) => a + b[1], 0) * r; for (const [k, w] of t) if ((s -= w) <= 0) return k; return 'partly'; }
  async fetchLive() {
    try { const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=23.5187&longitude=120.8079&current=temperature_2m,relative_humidity_2m,weather_code,cloud_cover,wind_speed_10m&timezone=Asia%2FTaipei', { referrerPolicy: 'no-referrer', credentials: 'omit' }); if (!r.ok) throw new Error(String(r.status)); const c = (await r.json()).current; if (this.mode !== 'live') return; this.liveInfo = { temp: c.temperature_2m, hum: c.relative_humidity_2m, code: c.weather_code }; const k = c.weather_code as number; this.key = k >= 95 ? 'storm' : k >= 85 || (k >= 71 && k <= 77) ? 'snow' : k === 65 || k === 82 || k === 67 ? 'rain' : k === 63 || k === 81 ? 'rain' : k >= 51 ? 'drizzle' : k === 45 || k === 48 ? 'fog' : c.cloud_cover > 80 ? 'overcast' : c.cloud_cover > 30 ? 'partly' : 'clear'; this.onChange(); }
    catch { if (this.mode === 'live') { this.liveInfo = null; this.mode = 'auto'; this.key = this.pick(); this.onChange(); this.onLiveFail(); } }
  }
  onLiveFail: () => void = () => {};
  temperature() { const l = this.local; if (this.mode === 'live' && this.liveInfo) return this.liveInfo.temp; const m = 11.4 + 4.4 * Math.sin(((l.doy - 105) / 365) * 6.283), d = 3.6 * Math.sin(((l.hours - 8.5) / 24) * 6.283); return m + d - this.cur.rain * 2.2 - this.cur.cover * d * 0.5 - this.cur.snow * Math.max(0, m + d + 1.5); }
  humidity() { if (this.mode === 'live' && this.liveInfo) return this.liveInfo.hum; return Math.round(Math.min(100, 68 + this.cur.cover * 14 + this.cur.mist * 700 + this.cur.rain * 16 + this.night * 6)); }
  private solve() { const s = sun(this.ms), m = moon(this.ms); this.sunDir.set(s.x, s.y, s.z); this.moonDir.set(m.dir.x, m.dir.y, m.dir.z); this.moonLit = m.lit; this.sunAlt = (Math.asin(s.y) * 180) / Math.PI; this.night = 1 - THREE.MathUtils.smoothstep(this.sunAlt, -9, 1); }
  private T = new THREE.Color();
  /** Push the state into the shared uniforms; rebuild the sky LUT when the light changed enough. */
  private refresh(force: boolean) {
    const a = this.sky.atmo, c = this.cur, sm = THREE.MathUtils.smoothstep; const sunK = sm(this.sunAlt, -1.2, 0.4), moonE = 0.030 * Math.pow(this.moonLit, 1.4) * sm(this.moonDir.y, -0.02, 0.08);
    const cov = sm(c.cover, 0.25, 0.95), sunE = this.sunAlt > -16 ? SUN_E : 0; const key = this.sunDir.y > -0.02;
    if (force || (!a.busy && (this.lastSun.dot(this.sunDir) < 0.9999995 || Math.abs(this.lastCover - cov) > 0.004))) {
      const t: [number, number, number] = [0, 0, 0]; a.T(6, this.sunDir.y, t); const mu = Math.max(0, this.sunDir.y) + 0.02 * sm(this.sunAlt, -4, 2), k = 0.30 / Math.PI / (1 + c.storm * 1.3 + c.dense * 0.25); const tw = 0.012 * sm(this.sunAlt, -9, 0); const mL = moonE * Math.max(0, this.moonDir.y) * 0.1; const oc: [number, number, number] = [0, 1, 2].map((i) => SUN_E * ((t[i] * 0.75 + (t[0] + t[1] + t[2]) / 3 * 0.25) * mu * k + tw * [0.7, 0.85, 1.15][i]) * [0.94, 1.08, 1.03][i] + mL * [0.8, 0.95, 1.2][i] + [0.0005, 0.00062, 0.0008][i]) as [number, number, number];
      a.begin(this.sunDir, sunE, this.moonDir, moonE, c.mie, cov * 0.94, oc); this.lastSun.copy(this.sunDir); this.lastCover = cov; if (force) a.step();
    }
    const d = key ? this.sunDir : this.moonDir; (G.uSunDir.value as THREE.Vector3).copy(d); if (d.y < 0.02) { (G.uSunDir.value as THREE.Vector3).y = 0.02; (G.uSunDir.value as THREE.Vector3).normalize(); }
    const sc = G.uSunCol.value as THREE.Vector3; if (key) { a.sunColor(this.sunDir.y, this.T); sc.set(this.T.r, this.T.g, this.T.b).multiplyScalar(SUN_E * sunK); } else { const f = sm(-this.sunAlt, 1.2, 6); a.sunColor(this.moonDir.y, this.T); sc.set(this.T.r * 0.78, this.T.g * 0.92, this.T.b * 1.15).multiplyScalar(moonE * f); }
    this.lightE = Math.max(sc.x, sc.y, sc.z);
    // passing cumulus dim the sun; an overcast deck removes the direct beam
    const n = Math.sin(this.cloudT * 0.021) * Math.sin(this.cloudT * 0.0137 + 1.7) * 0.5 + 0.5; const part = sm(c.cover, 0.2, 0.5) * (1 - cov); const vis = (1 - sm(c.cover, 0.55, 0.92)) * (1 - part * 0.85 * sm(n, 0.45, 0.7)); G.uSunVis.value = vis;
    const cu = this.sky.cu, su = this.sky.su; cu.uCover.value = c.cover; cu.uDense.value = c.dense; cu.uCirrus.value = c.cirrus; cu.uCT.value = this.cloudT; const t2: [number, number, number] = [0, 0, 0]; a.T(6.5, key || this.sunAlt > -6 ? this.sunDir.y : this.moonDir.y, t2); (cu.uCloudSun.value as THREE.Vector3).set(t2[0], t2[1], t2[2]).multiplyScalar(this.sunAlt > -6 ? SUN_E * 0.55 : moonE * 0.8);
    (su.uTrueSun.value as THREE.Vector3).copy(this.sunDir); a.sunColor(Math.max(this.sunDir.y, -0.03), this.T); (su.uSunDisc.value as THREE.Vector3).set(this.T.r, this.T.g, this.T.b).multiplyScalar(SUN_E * 0.55 * (1 - sm(c.cover, 0.5, 0.9))); (su.uMoonDir.value as THREE.Vector3).copy(this.moonDir); a.sunColor(this.moonDir.y, this.T); const md = 0.16 + 1.1 * (1 - this.night); (su.uMoonCol.value as THREE.Vector3).set(this.T.r, this.T.g * 0.98, this.T.b * 0.93).multiplyScalar(md);
    (su.uStar.value as THREE.Matrix3).fromArray(starMatrix(this.ms)).transpose(); su.uStarI.value = sm(-this.sunAlt, 5, 15) * (1 - 0.55 * this.moonLit * sm(this.moonDir.y, -0.05, 0.3)) * 0.35;
    G.uWind.value = c.wind; G.uWet.value = this.wet; G.uRain.value = c.rain; G.uSnow.value = this.snowG; G.uFlash.value = this.flash; (G.uFog.value as THREE.Vector4).set(c.haze, c.mist * (1 + 0.6 * this.night), c.mistH, c.patch);
    const L = this.pipe.look; L.sea = c.sea; L.sat = 1.12 * c.sat; L.con = 1.1 - 0.05 * c.cover; const warm = sm(this.sunAlt, 14, 2) * sm(this.sunAlt, -5, 0) * (1 - cov); L.temp.set(1 + 0.05 * warm - 0.03 * this.night, 1, 1 - 0.05 * warm + 0.05 * this.night + 0.02 * cov);
  }
  update(dt: number) {
    if (this.followClock) this.ms = Date.now(); else this.ms += dt * 1000 * this.speed; this.solve();
    const g = WEATHERS[this.key], k = 1 - Math.exp(-dt / 6), c = this.cur as unknown as Record<string, number>, q = g as unknown as Record<string, number>; for (const x in c) c[x] += (q[x] - c[x]) * k * (x === 'rain' || x === 'snow' ? (q[x] > c[x] ? 0.7 : 1.4) : 1);
    if (this.mode === 'auto') { this.autoT += dt * Math.max(1, Math.sqrt(Math.max(1, this.speed)) * 0.6); if (this.autoT > 150) { this.autoT = 0; const n = this.pick(); if (n !== this.key) { this.key = n; this.onChange(); } } }
    this.wet += ((this.cur.rain > 0.05 ? 1 : this.cur.mist > 0.02 ? 0.55 : 0) - this.wet) * (1 - Math.exp(-dt / (this.cur.rain > 0.05 ? 9 / (0.4 + this.cur.rain) : 60))); this.snowG += ((this.cur.snow > 0.2 ? 1 : 0) - this.snowG) * (1 - Math.exp(-dt / (this.cur.snow > 0.2 ? 38 : 26)));
    this.cloudT += dt * Math.min(40, 1 + Math.sqrt(Math.max(0, this.speed - 1)) * 0.8) * (0.7 + this.cur.wind);
    // lightning: a few return strokes, thunder follows at the speed of sound
    this.flash *= Math.exp(-dt * 9); if (this.cur.storm > 0.5) { this.nextL -= dt; if (this.nextL < 0) { this.nextL = 5 + Math.random() * 14; const p = 0.4 + Math.random() * 0.6, n = 1 + Math.floor(Math.random() * 3); this.flashSeq = Array.from({ length: n }, (_, i) => i * (0.06 + Math.random() * 0.12)); this.flashT = 0; this.power = p; this.onThunder(0.5 + (1 - p) * 6, p); } }
    if (this.flashSeq.length) { this.flashT += dt; while (this.flashSeq.length && this.flashSeq[0] <= this.flashT) { this.flashSeq.shift(); this.flash = this.power * 2.6; } }
    if (this.jumped) { this.jumped = false; this.sky.atmo.step(); this.refresh(true); this.sky.first = 1; this.pipe.expReset = 3; this.jumpT = 0; } else { this.refresh(false); if (this.sky.atmo.busy) this.sky.atmo.step(this.speed > 100 ? 16 : 6); } void this.dirty; void this.jumpT;
    G.uSH.value = this.sky.atmo.sh;
  }
  private power = 1;
}
