import * as THREE from 'three';
import { gunzipSync } from 'fflate';
import { G } from '../core/materials';
import { LAYER_FILES } from '../shaders/common';
export type P3 = [number, number, number];
export interface PathDef { name: string; kind: 'deck' | 'promenade' | 'stone' | 'cross' | 'susp' | 'arch'; w: number; p: P3[] }
export interface Giant { no: number; x: number; y: number; z: number; d: number; h: number }
export interface WorldJson {
  meta: { origin: number[]; near: { n: number; x0: number; z0: number; min: number; max: number }; far: { n: number; size: number; min: number; max: number }; trees: number };
  paths: PathDef[]; rails: { A: P3[]; B: P3[] }; platform: { core: [number, number][]; s0: number; s1: number }; stream: [number, number, number, number][]; streamBridge: number;
  polys: { name: string; kind: string; y: number; p: [number, number][] }[]; railings: { kind: string; p: P3[] }[]; buildings: { id: number; name: string; y: number; p: [number, number][] }[]; pagoda: [number, number]; roads: P3[][]; giants: Giant[];
}
export interface TreeRec { n: number; x: Float32Array; y: Float32Array; z: Float32Array; s: Uint8Array; h: Float32Array; g: Float32Array; r: Float32Array }
export interface WorldData { j: WorldJson; near: Float32Array; far: Float32Array; mask: Uint8ClampedArray; trees: TreeRec; stars: Float32Array }
const BASE = `${import.meta.env.BASE_URL}assets/`;
export type Progress = (done: number, total: number) => void;
async function buf(u: string) { const r = await fetch(BASE + u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); const b = new Uint8Array(await r.arrayBuffer()); return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b; }
function undelta(b: Uint8Array, n: number, lo: number, hi: number) { const N = n * n, o = new Float32Array(N), k = (hi - lo) / 65535; for (let j = 0; j < n; j++) { let a = 0; for (let i = 0; i < n; i++) { const q = j * n + i; a = (a + (b[q] | (b[N + q] << 8))) & 65535; o[q] = lo + a * k; } } return o; }
async function bitmap(u: string, size?: number) {
  const r = await fetch(BASE + u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); const b = await r.blob();
  const o: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }; if (size) { o.resizeWidth = o.resizeHeight = size; o.resizeQuality = 'high'; }
  try { return await createImageBitmap(b, o); } catch { return createImageBitmap(b); }
}
async function pixels(u: string, w: number, h = w) { const im = await bitmap(u); const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(im, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; }

/** Load-time corrections shared by the game and the route test. */
export function tidy(j: WorldJson) {
  // two short links the survey leaves out: boardwalk to the Xianglin ring deck, and paving to the pagoda
  j.paths.push({ name: 'xianglin', kind: 'deck', w: 1.7, p: [[6.25, 57.66, 164.45], [6.6, 57.74, 163.95], [6.98, 57.84, 163.4], [7.36, 57.92, 162.85], [7.75, 57.92, 162.3]] }, { name: 'pagoda', kind: 'stone', w: 1.8, p: [[45.6, 57.77, 190.85], [46.4, 57.77, 190.9], [47.2, 57.86, 191], [48, 58.1, 191.1], [49, 58.46, 191.2], [50, 58.55, 191.35], [51, 58.3, 191.5], [52, 58, 191.7], [53, 57.8, 191.9], [54.2, 57.76, 192.1], [55.6, 57.74, 192.3]] });
  j.polys = j.polys.filter((p) => p.name !== 'ciyunyard'); /* sloping yard: its paths carry the walkable surface */ const rise = (t: number) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI) * 0.55; for (const p of j.paths) if (p.kind === 'arch') { p.p.forEach((c, i) => (c[1] += rise(i / (p.p.length - 1)))); for (const q of j.railings) if (q.kind === 'arch') { const a = p.p[0], b = p.p[p.p.length - 1], dx = b[0] - a[0], dz = b[2] - a[2], L = dx * dx + dz * dz; q.p.forEach((c) => (c[1] += rise(((c[0] - a[0]) * dx + (c[2] - a[2]) * dz) / L))); } } }
export async function loadWorld(r: THREE.WebGLRenderer, texSize: number, onP: Progress): Promise<WorldData> {
  let done = 0; const jobs: Promise<unknown>[] = []; const total = 9 + LAYER_FILES.length * 2; const t = <T>(p: Promise<T>) => { const q = p.then((v) => { onP(++done, total); return v; }); jobs.push(q); return q; };
  const jp = t(fetch(BASE + 'world/world.json').then((x) => x.json() as Promise<WorldJson>)), nb = t(buf('world/near.bin')), fb = t(buf('world/far.bin')), tb = t(buf('world/trees.bin')), sb = t(buf('world/stars.bin')), zb = t(buf('world/noise.bin'));
  const j = await jp, N = j.meta.near.n; tidy(j); const m1 = t(pixels('world/mask_rgb.png', N)), m2 = t(pixels('world/mask_a.png', N));
  // surface texture arrays: decoded off-thread, uploaded layer by layer
  const gl = r.getContext() as WebGL2RenderingContext, L = LAYER_FILES.length, aniso = Math.min(8, r.capabilities.getMaxAnisotropy());
  const mk = (srgb: boolean) => { const x = new THREE.DataArrayTexture(null, texSize, texSize, L); x.format = THREE.RGBAFormat; x.type = THREE.UnsignedByteType; x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.wrapS = x.wrapT = THREE.RepeatWrapping; x.minFilter = THREE.LinearMipmapLinearFilter; x.magFilter = THREE.LinearFilter; x.anisotropy = aniso; x.generateMipmaps = false; return x; };
  const upload = async (srgb: boolean, sfx: string) => {
    const tex = gl.createTexture()!; const lv = Math.log2(texSize) + 1; r.state.activeTexture(gl.TEXTURE0); r.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, lv, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, texSize, texSize, L);
    await Promise.all(LAYER_FILES.map((f, i) => t(bitmap(`tex/${f}${sfx}`, texSize).then((im) => { r.state.activeTexture(gl.TEXTURE0); r.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, texSize, texSize, 1, gl.RGBA, gl.UNSIGNED_BYTE, im); im.close(); }))));
    r.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic'); if (ext) gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
    const x = mk(srgb); const pr = r.properties.get(x) as Record<string, unknown>; pr.__webglTexture = tex; pr.__webglInit = true; pr.__version = x.version; gl.bindTexture(gl.TEXTURE_2D_ARRAY, null); r.state.reset(); return x;
  };
  const cp = upload(true, '_c.webp'), np = upload(false, '_n.jpg');
  const fol = async (u: string, srgb: boolean) => { const im = await bitmap(u, texSize === 1024 ? 2048 : 1024); const x = new THREE.Texture(im as unknown as HTMLImageElement); x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.flipY = false; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; x.anisotropy = Math.min(4, aniso); x.needsUpdate = true; return x; };
  const fc = t(fol('tex/foliage_c.webp', true)), fn = t(fol('tex/foliage_n.jpg', false));
  G.uTexC.value = await cp; G.uTexN.value = await np; G.uFolC.value = await fc; G.uFolN.value = await fn;
  const near = undelta(await nb, N, j.meta.near.min, j.meta.near.max), far = undelta(await fb, j.meta.far.n, j.meta.far.min, j.meta.far.max);
  const a = await m1, b = await m2; for (let i = 0; i < N * N; i++) a[i * 4 + 3] = b[i * 4];
  const mt = new THREE.DataTexture(a, N, N, THREE.RGBAFormat); mt.magFilter = THREE.LinearFilter; mt.minFilter = THREE.LinearMipmapLinearFilter; mt.generateMipmaps = true; mt.needsUpdate = true; G.uMask.value = mt;
  const hf = new Uint16Array(N * N), lo = j.meta.near.min, sp = j.meta.near.max - lo; const ht = new THREE.DataTexture(null, N, N, THREE.RedFormat, THREE.FloatType);
  if (gl.getExtension('OES_texture_float_linear')) { const f = new Float32Array(N * N); for (let i = 0; i < f.length; i++) f[i] = (near[i] - lo) / sp; ht.image.data = f as unknown as Uint8Array; } else { for (let i = 0; i < hf.length; i++) hf[i] = THREE.DataUtils.toHalfFloat((near[i] - lo) / sp); ht.image.data = hf as unknown as Uint8Array; ht.type = THREE.HalfFloatType; }
  ht.magFilter = ht.minFilter = THREE.LinearFilter; ht.needsUpdate = true; G.uHeight.value = ht; (G.uHRange.value as THREE.Vector2).set(lo, sp); (G.uRect.value as THREE.Vector4).set(j.meta.near.x0 - 0.5, j.meta.near.z0 - 0.5, 1 / N, 1 / N);
  const nz = new THREE.Data3DTexture((await zb) as Uint8Array<ArrayBuffer>, 64, 64, 64); nz.format = THREE.RGFormat; nz.type = THREE.UnsignedByteType; nz.wrapS = nz.wrapT = nz.wrapR = THREE.RepeatWrapping; nz.minFilter = nz.magFilter = THREE.LinearFilter; nz.unpackAlignment = 1; nz.needsUpdate = true; (G.uNoise ??= { value: null }).value = nz;
  const T = await tb, n = T.length / 8, tr: TreeRec = { n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), s: new Uint8Array(n), h: new Float32Array(n), g: new Float32Array(n), r: new Float32Array(n) };
  for (let i = 0; i < n; i++) { const o = i * 8; tr.x[i] = j.meta.near.x0 + ((T[o] | (T[o + 1] << 8)) / 65535) * 768; tr.z[i] = j.meta.near.z0 + ((T[o + 2] | (T[o + 3] << 8)) / 65535) * 768; tr.s[i] = T[o + 4]; tr.h[i] = T[o + 5] / 6; tr.g[i] = T[o + 6] / 150; tr.r[i] = T[o + 7] / 255; }
  const s = await sb; const W: WorldData = { j, near, far, mask: a, trees: tr, stars: new Float32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)) };
  const links = j.paths.slice(-2).flatMap((p) => p.p); for (let i = 0; i < tr.n; i++) if (links.some((c) => Math.hypot(c[0] - tr.x[i], c[2] - tr.z[i]) < 1.7)) { const e = --tr.n; for (const a of [tr.x, tr.z, tr.s, tr.h, tr.g, tr.r]) a[i] = a[e]; i--; }
  for (let i = 0; i < tr.n; i++) tr.y[i] = heightAt(W, tr.x[i], tr.z[i]); await Promise.all(jobs); return W;
}
export function heightAt(w: WorldData, x: number, z: number) { const m = w.j.meta.near, n = m.n, u = Math.min(n - 1.001, Math.max(0, x - m.x0)), v = Math.min(n - 1.001, Math.max(0, z - m.z0)), i = u | 0, k = v | 0, a = u - i, b = v - k, o = k * n + i, H = w.near; return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + n] * (1 - a) + H[o + n + 1] * a) * b; }
export function maskAt(w: WorldData, x: number, z: number, c: number) { const m = w.j.meta.near, i = Math.min(m.n - 1, Math.max(0, Math.round(x - m.x0))), k = Math.min(m.n - 1, Math.max(0, Math.round(z - m.z0))); return w.mask[(k * m.n + i) * 4 + c] / 255; }
export function rngOf(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
