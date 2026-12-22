import * as THREE from 'three';
import { PREC, GLOBALS, NOISE, WIND, SHADOW, SKY, LIGHTING, TEXARR } from '../shaders/common';
type U = Record<string, THREE.IUniform>;
/** Uniform objects shared by reference between every material. */
export const G: U = {
  uTime: { value: 0 }, uWet: { value: 0 }, uRain: { value: 0 }, uSnow: { value: 0 }, uWind: { value: 0.3 }, uFrame: { value: 0 }, uFlash: { value: 0 }, uSunVis: { value: 1 }, uFogBase: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.3, 0.6, 0.2).normalize() }, uSunCol: { value: new THREE.Vector3(5, 5, 5) }, uSH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) }, uGround: { value: new THREE.Vector3(0.10, 0.105, 0.05) },
  uWindDir: { value: new THREE.Vector2(0.8, -0.6) }, uRect: { value: new THREE.Vector4() }, uMask: { value: null },
  uShMat: { value: [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()] }, uShPerM: { value: new THREE.Vector3(1, 1, 1) }, uShBias: { value: new THREE.Vector3(0.02, 0.05, 0.15) }, uShTexel: { value: 1 / 2048 }, uShTaps: { value: 8 }, uShTex: { value: null },
  uSkyLut: { value: null }, uNL: { value: 0 }, uLP: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) }, uLC: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uRoof: { value: null }, uRoofRect: { value: new THREE.Vector4() }, uTexC: { value: null }, uTexN: { value: null }, uFolC: { value: null }, uFolN: { value: null }, uHeight: { value: null }, uHRange: { value: new THREE.Vector2() },
};
export interface MatDesc { name: string; varyings?: string; attrs?: string; uniforms?: U; vsHead?: string; fsHead?: string; vs: string; fs: string; alphaFs?: string; post?: string; side?: THREE.Side; defines?: Record<string, string | number>; }
/** Builds the lit material and the matching depth-only material used by the shadow cascades. */
export function makeMaterial(d: MatDesc): { lit: THREE.ShaderMaterial; depth: THREE.ShaderMaterial } {
  const uniforms: U = { ...G, ...(d.uniforms ?? {}) };
  const vary = (dir: string) => `${dir} vec3 vP; ${dir} vec3 vN;\n` + (d.varyings ?? '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith('flat ') ? `flat ${dir} ${s.slice(5)};` : `${dir} ${s};`)).join('\n');
  const vert = (shadow: boolean) => `${PREC}${GLOBALS}${NOISE}${WIND}\n${shadow ? '#define SHADOW_PASS' : ''}\n${d.attrs ?? ''}\n${vary('out')}\n${d.vsHead ?? ''}
void main(){ vec3 wp=position, wn=normal;\n${d.vs}\nvP=wp; vN=wn; gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.); }`;
  const lit = new THREE.ShaderMaterial({ name: d.name, glslVersion: THREE.GLSL3, uniforms, defines: d.defines ?? {}, side: d.side ?? THREE.FrontSide, vertexShader: vert(false),
    fragmentShader: `${PREC}${GLOBALS}${NOISE}${SHADOW}${SKY}${LIGHTING}${TEXARR}\n${vary('in')}\nlayout(location=0) out vec4 oC;\n${d.fsHead ?? ''}
void main(){ Surf s=newSurf(); vec3 V=normalize(cameraPosition-vP); s.n=normalize(vN)*(gl_FrontFacing?1.:-1.); s.gn=s.n;\n${d.alphaFs ?? ''}\n${d.fs}\noC=shade(s,vP,V);${d.post ?? ''} }` });
  const depth = new THREE.ShaderMaterial({ name: d.name + ':depth', glslVersion: THREE.GLSL3, uniforms, defines: d.defines ?? {}, side: d.side ?? THREE.FrontSide, colorWrite: false, vertexShader: vert(true),
    fragmentShader: `${PREC}${GLOBALS}${NOISE}${TEXARR}\n${vary('in')}\nlayout(location=0) out vec4 oC;\n#define SHADOW_PASS\n${d.fsHead ?? ''}\nvoid main(){ ${d.alphaFs ?? ''}\noC=vec4(1.); }` });
  return { lit, depth };
}
