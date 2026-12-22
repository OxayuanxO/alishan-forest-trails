import * as THREE from 'three';
import { G } from './materials';
import * as S from '../shaders/post';
export interface Quality { name: 'low' | 'medium' | 'high' | 'ultra'; scale: number; maxPix: number; shadow: number; shTaps: number; ao: boolean; aoSteps: number; vol: number; volDiv: number; tex: number; dist: number; ground: number; ssr: boolean; cloud: number; cloudSteps: number; rain: number }
export const QUALITY: Record<string, Quality> = {
  low: { name: 'low', scale: 0.62, maxPix: 1.5e6, shadow: 1024, shTaps: 4, ao: false, aoSteps: 3, vol: 10, volDiv: 4, tex: 512, dist: 0.55, ground: 0.35, ssr: false, cloud: 384, cloudSteps: 20, rain: 4500 },
  medium: { name: 'medium', scale: 0.72, maxPix: 2.3e6, shadow: 1024, shTaps: 6, ao: true, aoSteps: 3, vol: 14, volDiv: 3, tex: 1024, dist: 0.78, ground: 0.6, ssr: false, cloud: 512, cloudSteps: 26, rain: 8000 },
  high: { name: 'high', scale: 0.84, maxPix: 3.7e6, shadow: 2048, shTaps: 8, ao: true, aoSteps: 4, vol: 22, volDiv: 2, tex: 1024, dist: 1, ground: 1, ssr: true, cloud: 768, cloudSteps: 34, rain: 13000 },
  ultra: { name: 'ultra', scale: 1, maxPix: 8.3e6, shadow: 2048, shTaps: 14, ao: true, aoSteps: 6, vol: 36, volDiv: 2, tex: 1024, dist: 1.35, ground: 1.3, ssr: true, cloud: 1024, cloudSteps: 48, rain: 20000 },
};
const HF = THREE.HalfFloatType;
const rt = (w: number, h: number, o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: HF, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o });
export class Pass {
  static geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  static cam = new THREE.Camera();
  mat: THREE.ShaderMaterial; scene = new THREE.Scene();
  constructor(fs: string, uniforms: Record<string, THREE.IUniform>) {
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: S.FS_VERT, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    const m = new THREE.Mesh(Pass.geo, this.mat); m.frustumCulled = false; this.scene.add(m); this.scene.matrixAutoUpdate = false;
  }
  u(k: string, v: unknown) { (this.mat.uniforms[k] ??= { value: null }).value = v; return this; }
  run(r: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget | null) { r.setRenderTarget(t); r.render(this.scene, Pass.cam); }
}
const un = (...k: string[]) => Object.fromEntries(k.map((x) => [x, { value: null as unknown }])) as Record<string, THREE.IUniform>;
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class Pipeline {
  W = 1; H = 1; w = 1; h = 1; frame = 0; reset = true; expReset = 0; dyn = 1; depthU: THREE.IUniform = { value: null };
  main!: THREE.WebGLRenderTarget; prevMain!: THREE.WebGLRenderTarget; comp!: THREE.WebGLRenderTarget; hist!: THREE.WebGLRenderTarget[]; aoA!: THREE.WebGLRenderTarget; aoB!: THREE.WebGLRenderTarget; vol!: THREE.WebGLRenderTarget; volB!: THREE.WebGLRenderTarget; mips: THREE.WebGLRenderTarget[] = []; ups: THREE.WebGLRenderTarget[] = []; exp: THREE.WebGLRenderTarget[];
  shadowRT!: THREE.WebGLRenderTarget; hi = 0; ei = 0;
  prevVP = new THREE.Matrix4(); VP = new THREE.Matrix4(); jVP = new THREE.Matrix4(); invVP = new THREE.Matrix4();
  look = { ev: 0, sat: 1.12, con: 1.1, temp: new THREE.Vector3(1, 1, 1), bloom: 0.055, vig: 0.42, grain: 0.022, sharp: 0.55, fade: 1, sea: 0 };
  water: { uPrev: THREE.IUniform; uPrevD: THREE.IUniform; uPrevVP: THREE.IUniform; uSSR: THREE.IUniform } = { uPrev: { value: null }, uPrevD: { value: null }, uPrevVP: { value: this.prevVP }, uSSR: { value: 0 } };
  private p: Record<string, Pass>;
  constructor(public r: THREE.WebGLRenderer, public q: Quality) {
    const sharedFog = { uNoise: G.uNoise ?? (G.uNoise = { value: null }), uFog: G.uFog ?? (G.uFog = { value: new THREE.Vector4(0.0004, 0.004, 14, 0.7) }), uFogTint: G.uFogTint ?? (G.uFogTint = { value: new THREE.Vector3(1, 1, 1) }) };
    this.p = {
      ao: new Pass(S.GTAO, un('tDepth', 'uInvVP', 'uNF', 'uRes', 'uTanHalf', 'uFrame', 'uSteps')), aoB: new Pass(S.AOBLUR, un('tDepth', 'uInvVP', 'uNF', 'tSrc', 'uRes')),
      vol: new Pass(S.VOLUME, { ...G, ...sharedFog, ...un('tDepth', 'uInvVP', 'uNF', 'uCam', 'uVSteps', 'uVMax') }),
      comp: new Pass(S.COMPOSITE, { ...G, ...sharedFog, ...un('tDepth', 'uInvVP', 'uNF', 'uCam', 'tColor', 'tAO', 'tVol', 'uVolRes', 'uVMax', 'uSea', 'uAO') }),
      taa: new Pass(S.TAAU, un('tDepth', 'uInvVP', 'uNF', 'tCur', 'tHist', 'uRes', 'uORes', 'uJit', 'uPrevVP', 'uReset')),
      down: new Pass(S.DOWN, un('tSrc', 'uTx', 'uFirst')), up: new Pass(S.UP, un('tSrc', 'tBase', 'uTx', 'uK')), exp: new Pass(S.EXPOSE, un('tSrc', 'tPrev', 'uDt', 'uReset')),
      fin: new Pass(S.FINAL, un('tSrc', 'tBloom', 'tExp', 'tBase', 'uRes', 'uTimeF', 'uEV', 'uSharp', 'uVig', 'uGrain', 'uSat', 'uCon', 'uBloom', 'uFade', 'uLens', 'uAuto', 'uTemp')),
    };
    this.exp = [0, 1].map(() => rt(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })); this.setShadow(q.shadow);
  }
  setShadow(size: number) {
    this.shadowRT?.depthTexture?.dispose(); this.shadowRT?.dispose(); const d = new THREE.DepthTexture(size * 2, size * 2, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.magFilter = d.minFilter = THREE.LinearFilter;
    this.shadowRT = new THREE.WebGLRenderTarget(size * 2, size * 2, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthTexture: d, depthBuffer: true, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    G.uShTex.value = d; G.uShTexel.value = 1 / size;
  }
  resize(W: number, H: number) {
    const px = W * H; const dpr = Math.min(1, Math.sqrt(this.q.maxPix / px)); this.W = Math.max(2, Math.round(W * dpr)); this.H = Math.max(2, Math.round(H * dpr));
    this.r.setPixelRatio(1); this.r.setSize(this.W, this.H, false); this.alloc();
  }
  alloc() {
    const s = this.q.scale * this.dyn; this.w = Math.max(2, Math.round(this.W * s)); this.h = Math.max(2, Math.round(this.H * s)); const { w, h } = this;
    for (const t of [this.main, this.prevMain, this.comp, ...(this.hist ?? []), this.aoA, this.aoB, this.vol, this.volB, ...this.mips, ...this.ups]) { t?.depthTexture?.dispose(); t?.dispose(); }
    const mk = () => { const d = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); d.minFilter = d.magFilter = THREE.NearestFilter; return rt(w, h, { depthBuffer: true, depthTexture: d }); };
    this.main = mk(); this.prevMain = this.q.ssr ? mk() : this.main; this.comp = rt(w, h); this.hist = [rt(this.W, this.H), rt(this.W, this.H)];
    const aw = w >> 1, ah = h >> 1, R8 = { format: THREE.RedFormat, type: THREE.UnsignedByteType } as const; this.aoA = rt(aw, ah, R8); this.aoB = rt(aw, ah, R8);
    this.vol = rt(w / this.q.volDiv, h / this.q.volDiv); this.volB = rt(w / this.q.volDiv, h / this.q.volDiv);
    this.mips = []; this.ups = []; let mw = this.W, mh = this.H; for (let i = 0; i < 6 && Math.min(mw, mh) > 8; i++) { mw >>= 1; mh >>= 1; this.mips.push(rt(mw, mh)); this.ups.push(rt(mw, mh)); }
    this.reset = true;
  }
  jitter = new THREE.Vector2();
  render(scene: THREE.Scene, overlay: THREE.Scene, cam: THREE.PerspectiveCamera, dt: number, time: number) {
    const { r, p, w, h } = this, q = this.q; this.frame++; G.uFrame.value = this.frame;
    const n = 1 + (this.frame % 16); this.jitter.set(halton(n, 2) - 0.5, halton(n, 3) - 0.5);
    cam.updateMatrixWorld(); cam.updateProjectionMatrix(); this.VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    cam.projectionMatrix.elements[8] -= (2 * this.jitter.x) / w; cam.projectionMatrix.elements[9] -= (2 * this.jitter.y) / h; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.jVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.invVP.copy(this.jVP).invert();
    if (q.ssr) { const t = this.main; this.main = this.prevMain; this.prevMain = t; this.water.uPrev.value = this.hist[this.hi].texture; this.water.uPrevD.value = this.prevMain.depthTexture; this.water.uSSR.value = this.reset ? 0 : 1; } else this.water.uSSR.value = 0;
    r.setRenderTarget(this.main); r.clear(true, true, false); r.render(scene, cam);
    const D = this.main.depthTexture, NF = new THREE.Vector2(cam.near, cam.far), th = Math.tan((cam.fov * Math.PI) / 360), TH = new THREE.Vector2(th * cam.aspect, th); const cp = cam.position;
    if (q.ao) { p.ao.u('tDepth', D).u('uNF', NF).u('uRes', new THREE.Vector2(this.aoA.width, this.aoA.height)).u('uTanHalf', TH).u('uFrame', this.frame).u('uSteps', q.aoSteps).run(r, this.aoA); p.aoB.u('tDepth', D).u('uNF', NF).u('tSrc', this.aoA.texture).u('uRes', new THREE.Vector2(this.aoA.width, this.aoA.height)).run(r, this.aoB); }
    const VM = 130; p.vol.u('tDepth', D).u('uInvVP', this.invVP).u('uNF', NF).u('uCam', cp).u('uVSteps', q.vol).u('uVMax', VM).run(r, this.vol);
    const vr = new THREE.Vector2(this.vol.width, this.vol.height); p.aoB.u('tDepth', D).u('uNF', NF).u('tSrc', this.vol.texture).u('uRes', vr).run(r, this.volB);
    p.comp.u('tDepth', D).u('uInvVP', this.invVP).u('uNF', NF).u('uCam', cp).u('tColor', this.main.texture).u('tAO', this.aoB.texture).u('tVol', this.volB.texture).u('uVolRes', vr).u('uVMax', VM).u('uSea', this.look.sea).u('uAO', q.ao).run(r, this.comp);
    this.depthU.value = D; r.setRenderTarget(this.comp); r.render(overlay, cam);
    const o = this.hist[1 - this.hi], hs = this.hist[this.hi]; p.taa.u('tDepth', D).u('uInvVP', this.invVP).u('uNF', NF).u('tCur', this.comp.texture).u('tHist', hs.texture).u('uRes', new THREE.Vector2(w, h)).u('uORes', new THREE.Vector2(this.W, this.H)).u('uJit', this.jitter).u('uPrevVP', this.prevVP).u('uReset', this.reset ? 1 : 0).run(r, o); this.hi = 1 - this.hi;
    let src: THREE.Texture = o.texture; this.mips.forEach((m, i) => { p.down.u('tSrc', src).u('uTx', new THREE.Vector2(0.5 / m.width, 0.5 / m.height)).u('uFirst', i === 0 ? 1 : 0).run(r, m); src = m.texture; });
    const L = this.mips.length; let up = this.mips[L - 1].texture; for (let i = L - 2; i >= 0; i--) { const m = this.ups[i]; p.up.u('tSrc', up).u('tBase', this.mips[i].texture).u('uTx', new THREE.Vector2(1 / m.width, 1 / m.height)).u('uK', 0.62).run(r, m); up = m.texture; }
    p.exp.u('tSrc', this.mips[Math.min(3, L - 1)].texture).u('tPrev', this.exp[this.ei].texture).u('uDt', Math.min(dt, 0.2)).u('uReset', this.frame < 4 || this.expReset-- > 0 ? 1 : 0).run(r, this.exp[1 - this.ei]); this.ei = 1 - this.ei;
    const k = this.look; p.fin.u('tSrc', o.texture).u('tBloom', up).u('tBase', this.ups[Math.max(0, Math.min(L - 2, 3))].texture).u('tExp', this.exp[this.ei].texture).u('uRes', new THREE.Vector2(this.W, this.H)).u('uTimeF', time).u('uEV', k.ev).u('uSharp', k.sharp).u('uVig', k.vig).u('uGrain', k.grain).u('uSat', k.sat).u('uCon', k.con).u('uBloom', k.bloom).u('uFade', k.fade).u('uLens', 0).u('uAuto', 1).u('uTemp', k.temp).run(r, null);
    this.prevVP.copy(this.VP); this.reset = false;
  }
}
