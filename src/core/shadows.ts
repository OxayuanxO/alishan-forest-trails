import * as THREE from 'three';
import { G } from './materials';
import type { Pipeline } from './pipeline';
/** Three cached cascades packed in one atlas. Far cascades refresh rarely; all are texel-snapped. */
export class Cascades {
  half = [11, 38, 135]; every = [1, 3, 9]; cams = [0, 1, 2].map(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 400)); age = [99, 99, 99]; live = false; lastDir = [0, 1, 2].map(() => new THREE.Vector3()); center = [0, 1, 2].map(() => new THREE.Vector3());
  onCascade: (i: number, c: THREE.Vector3, half: number, dir: THREE.Vector3) => void = () => {};
  constructor(private pipe: Pipeline) { if (pipe.q.name === 'low') this.every = [2, 5, 14]; }
  invalidate() { this.age.fill(99); }
  update(scene: THREE.Scene, cam: THREE.PerspectiveCamera, dir: THREE.Vector3, enabled: boolean) {
    if (!enabled) return; const r = this.pipe.r, size = this.pipe.q.shadow; const fw = new THREE.Vector3(); cam.getWorldDirection(fw); fw.y = 0; if (fw.lengthSq() > 1e-4) fw.normalize(); let budget = 2;
    for (let i = 0; i < 3; i++) {
      const c = cam.position.clone().addScaledVector(fw, this.half[i] * 0.55); c.y = cam.position.y - 1.2; const h = this.half[i];
      const moved = c.distanceTo(this.center[i]) > h * 0.16, turned = this.lastDir[i].dot(dir) < 0.999995; this.age[i]++;
      if (!(this.age[i] > 90 || ((moved || turned || i === 0 || (this.live && i === 1)) && this.age[i] >= this.every[i])) || (budget <= 0 && this.age[i] < 90)) continue; budget--;
      this.age[i] = 0; this.center[i].copy(c); this.lastDir[i].copy(dir);
      const o = this.cams[i], up = Math.abs(dir.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0); const back = i === 2 ? 210 : 120; o.left = o.bottom = -h; o.right = o.top = h; o.near = 0; o.far = back + h * 1.6 + 60;
      const m = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), up), inv = m.clone().invert(), l = c.clone().applyMatrix4(inv), tx = (2 * h) / size; l.x = Math.round(l.x / tx) * tx; l.y = Math.round(l.y / tx) * tx; c.copy(l.applyMatrix4(m));
      o.position.copy(c).addScaledVector(dir, back); o.up.copy(up); o.quaternion.setFromRotationMatrix(m); o.updateMatrixWorld(); o.updateProjectionMatrix();
      const M = G.uShMat.value[i] as THREE.Matrix4; M.makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5).multiply(o.projectionMatrix).multiply(o.matrixWorldInverse);
      (G.uShPerM.value as THREE.Vector3).setComponent(i, 1 / (2 * h)); (G.uShBias.value as THREE.Vector3).setComponent(i, tx * 1.9 + 0.012);
      this.onCascade(i, c, h, dir); const ox = i === 1 ? size : 0, oy = i === 2 ? size : 0; r.setRenderTarget(this.pipe.shadowRT); r.setViewport(ox, oy, size, size); r.setScissor(ox, oy, size, size); r.setScissorTest(true);
      const rtv = this.pipe.shadowRT; rtv.viewport.set(ox, oy, size, size); rtv.scissor.set(ox, oy, size, size); rtv.scissorTest = true; r.setRenderTarget(rtv); r.clear(false, true, false); r.render(scene, o); rtv.scissorTest = false;
    }
    r.setScissorTest(false); r.setViewport(0, 0, this.pipe.W, this.pipe.H);
  }
}
