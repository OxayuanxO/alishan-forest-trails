// Opening shot: a slow title drift high in the canopy light, then one crane move down to the platform.
import * as THREE from 'three';
import type { Player } from './player';
import type { WorldData } from '../world/data';
const E = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);
export class Cine {
  on = false; idle = true; private t = 0; private dur = 11; private done: () => void = () => {}; private pos!: THREE.CatmullRomCurve3; private look!: THREE.CatmullRomCurve3; private p0 = new THREE.Vector3(); private l0 = new THREE.Vector3(); private f0 = 50; private T = 0;
  prepare(pl: Player, _w: WorldData) {
    const eye = pl.pos.clone().setY(pl.pos.y + 1.64), d = new THREE.Vector3(Math.sin(pl.yaw), 0.03, -Math.cos(pl.yaw)); const A = new THREE.Vector3(25, 24, 12), LA = new THREE.Vector3(-24.2, 13, -51);
    this.pos = new THREE.CatmullRomCurve3([A, new THREE.Vector3(17, 17, 5), new THREE.Vector3(4, 7.2, -1.8), eye.clone().addScaledVector(d, -7).setY(eye.y + 1.1), eye], false, 'centripetal'); this.look = new THREE.CatmullRomCurve3([LA, new THREE.Vector3(-30, 7, -44), new THREE.Vector3(-44, 3, -32), eye.clone().addScaledVector(d, 16), eye.clone().addScaledVector(d, 24)], false, 'centripetal');
  }
  private place(cam: THREE.PerspectiveCamera, p: THREE.Vector3, l: THREE.Vector3, fov: number) { cam.position.copy(p); const d = l.clone().sub(p).normalize(); cam.quaternion.setFromEuler(new THREE.Euler(Math.asin(d.y), -Math.atan2(d.x, -d.z), 0, 'YXZ')); cam.fov = cam.aspect < 1 ? Math.min(80, fov * 1.35) : fov; }
  play(quick: boolean, done: () => void) { this.idle = false; this.on = true; this.t = 0; this.done = done; if (quick) this.dur = 0.01; }
  skip() { if (this.t > 0.6) this.t = Math.max(this.t, this.dur - 0.9); }
  update(dt: number, cam: THREE.PerspectiveCamera, pl: Player) {
    this.T += dt; const sway = new THREE.Vector3(Math.sin(this.T * 0.11) * 1.3, Math.sin(this.T * 0.17) * 0.35, Math.cos(this.T * 0.09) * 0.9);
    if (this.idle) { this.p0.copy(this.pos.points[0]).add(sway); this.l0.copy(this.look.points[0]); this.place(cam, this.p0, this.l0, this.f0); return; }
    this.t += dt; const k = E(Math.min(1, this.t / this.dur)), p = this.pos.getPoint(k), l = this.look.getPoint(k); p.addScaledVector(sway, 1 - k); this.place(cam, p, l, this.f0 + (pl.baseFov - this.f0) * k); if (this.t >= this.dur) { this.on = false; pl.fov = cam.fov; this.done(); }
  }
}
