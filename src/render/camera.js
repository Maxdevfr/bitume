// Caméras : poursuite (avec inertie et FOV dépendant de la vitesse), intérieur (tête mobile, regard libre), capot, pare-chocs, drone, mode photo.
import * as THREE from 'three';
import { clamp, lerp } from '../util.js';

export const CAM_MODES = ['poursuite', 'intérieur', 'capot', 'pare-chocs', 'drone'];
/** Réglage sauvegardé : nom de caméra, ou (anciennes versions) index dans l'ancien ordre poursuite, capot, cockpit, pare-chocs, drone. */
export const camIndex = (v) => typeof v === 'string' ? Math.max(0, CAM_MODES.indexOf(v)) : (({ 0: 0, 1: 2, 2: 1, 3: 3, 4: 4 })[v] ?? 0);

export class CameraRig {
  constructor(camera) {
    this.camera = camera; this.mode = 0; this.prevMode = 0;
    this.pos = new THREE.Vector3(); this.look = new THREE.Vector3();
    this.heading = 0; this.fov = 62; this.shake = 0;
    this.q = new THREE.Quaternion(); this.tmp = new THREE.Vector3(); this.tmp2 = new THREE.Vector3();
    this.initialized = false; this.lookBack = 0; this.orbit = 0; this.photo = false; this.photoYaw = 0; this.photoPitch = 0.1; this.photoDist = 6;
    this.baseFov = 62; this.t = 0;
    // vue intérieure : mouvements de tête et regard libre (lookX/lookY : stick droit ou souris, -1..1)
    this.headX = 0; this.headY = 0; this.headZ = 0; this.cornerYaw = 0; this.freeYaw = 0; this.freePitch = 0;
    this.lookX = 0; this.lookY = 0;
  }
  next() { this.mode = (this.mode + 1) % CAM_MODES.length; this.initialized = false; }
  /** Bascule directe vers / depuis la vue intérieure. */
  toggleInterior() {
    if (this.mode === 1) this.mode = this.prevMode; else { this.prevMode = this.mode; this.mode = 1; }
    this.initialized = false;
  }

  /** vehicule : Vehicle ; visual : CarVisual (pose interpolée via root) ; groundFn(x,z) → hauteur du sol */
  update(dt, v, visual, groundFn, lookBack = false, extraShake = 0) {
    const cam = this.camera, root = visual.root;
    this.t += dt;
    const speed = v.speed;
    const target = this.lookBack += ((lookBack ? 1 : 0) - this.lookBack) * Math.min(1, dt * 8);
    const q = root.quaternion;
    // axes de la voiture dans le monde
    const fwd = this.tmp.set(0, 0, 1).applyQuaternion(q);
    const heading = Math.atan2(fwd.x, fwd.z);
    const p = root.position;
    let desiredFov = this.baseFov;
    const mode = CAM_MODES[this.mode];
    if (this.photo) {
      const r = this.photoDist;
      cam.position.set(p.x + Math.sin(this.photoYaw) * Math.cos(this.photoPitch) * r, p.y + 0.8 + Math.sin(this.photoPitch) * r, p.z + Math.cos(this.photoYaw) * Math.cos(this.photoPitch) * r);
      const gy = groundFn(cam.position.x, cam.position.z) + 0.35; if (cam.position.y < gy) cam.position.y = gy;
      cam.lookAt(p.x, p.y + 0.6, p.z); cam.fov = 45; cam.updateProjectionMatrix(); return;
    }
    if (mode === 'poursuite') {
      // le cap de la caméra suit celui de la voiture avec inertie (et un peu de la direction de la vitesse en dérapage)
      let vh = heading;
      if (speed > 6) { const vheading = Math.atan2(v.vx, v.vz); let d = vheading - heading; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; vh = heading + clamp(d, -0.5, 0.5) * 0.5; }
      if (!this.initialized) { this.heading = vh; }
      let d = vh - this.heading; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.heading += d * Math.min(1, dt * (3.2 + speed * 0.02));
      const dist = 6.4 + speed * 0.018, height = 1.95 + speed * 0.004;
      const hh = this.heading + target * Math.PI;
      const wx = p.x - Math.sin(hh) * dist * (target > 0.5 ? -0.55 : 1), wz = p.z - Math.cos(hh) * dist * (target > 0.5 ? -0.55 : 1);
      const gy = groundFn(wx, wz) + 0.7;
      const wy = Math.max(p.y + height, gy);
      if (!this.initialized) { this.pos.set(wx, wy, wz); this.initialized = true; }
      const k = 1 - Math.exp(-dt * 14);
      this.pos.x += (wx - this.pos.x) * k; this.pos.z += (wz - this.pos.z) * k; this.pos.y += (wy - this.pos.y) * (1 - Math.exp(-dt * 9));
      cam.position.copy(this.pos);
      this.look.set(p.x + Math.sin(heading) * 6 * (target > 0.5 ? -1 : 1), p.y + 0.95, p.z + Math.cos(heading) * 6 * (target > 0.5 ? -1 : 1));
      desiredFov = this.baseFov + clamp(speed * 0.1, 0, 14);
    } else {
      const off = mode === 'capot' ? v.spec.cam.hood : mode === 'intérieur' ? v.spec.cam.cockpit : mode === 'pare-chocs' ? v.spec.cam.bumper : v.spec.cam.drone;
      let ox = off[0], oy = off[1], oz = off[2], yawOff = 0, pitchOff = 0;
      if (mode === 'intérieur') {
        // tête : retard sur les accélérations (vers l'extérieur du virage, vers l'avant au freinage), regard qui anticipe le virage
        const kk = 1 - Math.exp(-dt * 7);
        // amplitudes volontairement faibles : au-delà, le volant et le compteur quittent le centre de l'écran en virage
        this.headX += (clamp(-v.latG * 0.015, -0.02, 0.02) - this.headX) * kk;
        this.headZ += (clamp(-v.lonG * 0.022, -0.045, 0.045) - this.headZ) * kk;
        this.headY += (clamp(-Math.abs(v.latG) * 0.006, -0.015, 0) - this.headY) * kk;
        this.cornerYaw += (clamp(v.yawRate * 0.08, -0.05, 0.05) * clamp(speed / 12, 0, 1) - this.cornerYaw) * (1 - Math.exp(-dt * 3.5));
        const kf = 1 - Math.exp(-dt * 9);
        this.freeYaw += (-this.lookX * 1.7 - this.freeYaw) * kf;
        this.freePitch += (this.lookY * 0.55 - this.freePitch) * kf;   // lookX > 0 = regard à droite (lacet positif = vers la gauche)
        ox += this.headX - this.freeYaw * 0.025; oy += this.headY; oz += this.headZ;
        yawOff = this.cornerYaw + this.freeYaw; pitchOff = this.freePitch - 0.02;
      }
      this.tmp2.set(ox, oy, oz).applyQuaternion(q).add(p);
      cam.position.copy(this.tmp2);
      const dir = this.tmp.set(0, 0, 1).applyQuaternion(q);
      if (mode === 'drone') { this.tmp2.set(0, 0.2, 14).applyQuaternion(q).add(p); this.look.copy(this.tmp2); }
      else {
        const sign = target > 0.5 ? -1 : 1;
        const up = this.tmp2.set(0, 1, 0).applyQuaternion(q);
        if (yawOff) dir.applyAxisAngle(up, yawOff);
        this.look.copy(cam.position).addScaledVector(dir, 10 * sign).addScaledVector(up, -0.15 + pitchOff * 10);
      }
      desiredFov = (mode === 'intérieur' ? 70 : mode === 'capot' ? 66 : 72) + clamp(speed * 0.06, 0, 8);
      this.initialized = true;
    }
    // secousses (vitesse, bordures, impacts)
    this.shake = Math.max(this.shake * Math.exp(-dt * 6), extraShake);
    const sh = this.shake + (mode === 'capot' ? Math.min(speed * 0.00015, 0.005) : mode === 'intérieur' ? Math.min(speed * 0.00006, 0.0015) : 0)   // vibration de fond très discrète (l'ancienne, ±2 cm, faisait onduler tout l'habitacle);
    cam.position.x += (Math.sin(this.t * 41.3) + Math.sin(this.t * 17.9)) * sh * 0.5;
    cam.position.y += Math.sin(this.t * 37.1 + 1.7) * sh * 0.5;
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    if (mode === 'poursuite') { cam.rotateZ(clamp(-v.latG * 0.012, -0.03, 0.03)); }
    this.fov += (desiredFov - this.fov) * Math.min(1, dt * 4);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
