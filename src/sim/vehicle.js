// Simulation d'une voiture : corps rigide 6 ddl + 4 suspensions à rayon + pneus + groupe motopropulseur.
//
// Repère du corps : X = gauche, Y = haut, Z = avant (droitier). Pas de physique fixe (typiquement 240 Hz).
// Le code évite toute allocation dans la boucle chaude (Float64Array / champs numériques).
import { clamp, interp, sign } from '../util.js';
import { Tire } from './tire.js';

export const G = 9.81;
export const RHO = 1.2;
export const SURF = { ASPHALT: 0, KERB: 1, GRASS: 2, DIRT: 3, SAND: 4, GRAVEL: 5, WATER: 6 };

export class GroundSample {
  constructor() { this.h = 0; this.nx = 0; this.ny = 1; this.nz = 0; this.grip = 1; this.rr = 0; this.surf = 0; }
}

class Wheel {
  constructor(i, front, left) {
    this.i = i; this.front = front; this.left = left; this.driven = false;
    this.mx = 0; this.my = 0; this.mz = 0;        // point d'ancrage (haut de suspension), repère corps
    this.k = 0; this.cBump = 0; this.cReb = 0; this.lFree = 0; this.rcH = 0.08;
    this.tire = null;
    this.steer = 0; this.spin = 0; this.omega = 0;
    this.L = 0; this.comp = 0; this.Fs = 0; this.Fz = 0; this.contact = false;
    this.cx = 0; this.cy = 0; this.cz = 0;        // point de contact monde
    this.nx = 0; this.ny = 1; this.nz = 0;
    this.fx_ = 0; this.fy_ = 0; this.fz_ = 0;     // axe longitudinal monde de la roue
    this.lx_ = 0; this.ly_ = 0; this.lz_ = 0;     // axe latéral (gauche) monde
    this.vLong = 0; this.vLat = 0; this.kappa = 0; this.tanA = 0;
    this.fxU = 0; this.fyU = 0; this.Kx = 0; this.Ky = 0; this.fMaxX = 0;   // forces pneu non bornées + raideurs
    this.Fx = 0; this.Fy = 0;                    // forces pneu appliquées (sur la voiture)
    this.sat = 0; this.skid = 0; this.surf = 0; this.grip = 1; this.rr = 0;
    this.rate = 0; this.absF = 1; this.Td = 0; this.Tfric = 0; this.brakeT = 0;
  }
}

export class Vehicle {
  /** @param {object} spec  voir cars.js ; @param {object} world  voir collide.js (ground/queryStatic) */
  constructor(spec, world) {
    this.spec = spec;
    this.world = world;
    const s = spec;
    this.mass = s.mass;
    this.Ix = s.inertia[0]; this.Iy = s.inertia[1]; this.Iz = s.inertia[2];
    const L = s.wheelbase;
    this.a = L * (1 - s.frontWeight);   // CG → essieu avant
    this.b = L * s.frontWeight;         // CG → essieu arrière
    this.R = s.wheelRadius;

    // --- roues -------------------------------------------------------------------------------------------
    this.wheels = [];
    const sus = s.susp;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, left = (i & 1) === 0;
      const w = new Wheel(i, front, left);
      const track = front ? s.trackF : s.trackR;
      w.mx = (left ? 1 : -1) * track / 2;
      w.mz = front ? this.a : -this.b;
      w.my = -s.cgHeight + s.wheelRadius + sus.restLen;
      w.k = front ? sus.kF : sus.kR;
      w.cBump = front ? sus.cBumpF : sus.cBumpR;
      w.cReb = front ? sus.cRebF : sus.cRebR;
      w.rcH = front ? sus.rcF : sus.rcR;
      const axleLoad = s.mass * G * (front ? s.frontWeight : 1 - s.frontWeight) / 2;
      w.lFree = sus.restLen + axleLoad / w.k;
      w.tire = new Tire(front ? s.tireF : s.tireR);
      this.wheels.push(w);
    }
    const dt = s.drivetrain.type;
    const fb = (dt === 'AWD' || dt === 'EV') ? (s.drivetrain.frontBias ?? 0.5) : dt === 'FWD' ? 1 : 0;
    this.share = [fb / 2, fb / 2, (1 - fb) / 2, (1 - fb) / 2];
    for (let i = 0; i < 4; i++) this.wheels[i].driven = this.share[i] > 0;
    this.lMax = sus.restLen + sus.travelDown;
    this.lMin = sus.restLen - sus.travelUp;

    // --- état du corps -------------------------------------------------------------------------------------
    this.px = 0; this.py = 1; this.pz = 0;
    this.qx = 0; this.qy = 0; this.qz = 0; this.qw = 1;
    this.vx = 0; this.vy = 0; this.vz = 0;       // vitesse monde
    this.wx = 0; this.wy = 0; this.wz = 0;       // vitesse angulaire, repère CORPS
    this.owx = 0; this.owy = 0; this.owz = 0;    // vitesse angulaire monde (calculée)
    // pose précédente (interpolation du rendu)
    this.ppx = 0; this.ppy = 1; this.ppz = 0; this.pqx = 0; this.pqy = 0; this.pqz = 0; this.pqw = 1;
    // matrice de rotation (colonnes = axes corps dans le monde)
    this.r00 = 1; this.r01 = 0; this.r02 = 0; this.r10 = 0; this.r11 = 1; this.r12 = 0; this.r20 = 0; this.r21 = 0; this.r22 = 1;
    this.Fx = 0; this.Fy = 0; this.Fz = 0; this.Tx = 0; this.Ty = 0; this.Tz = 0;

    // --- commandes ---------------------------------------------------------------------------------------
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: 0, shift: 0 };
    this.assist = { abs: true, tcs: true, automatic: true, autoReverse: true, steerSpeed: 1.0, counterSteer: 0.0, steerAssist: 0.0 };
    this.gripScale = 1.0;      // météo : 1 sec, <1 mouillé
    this._muLat = 0.5 * (s.tireF.mu * s.tireF.muY + s.tireR.mu * s.tireR.muY);   // adhérence latérale typique (direction assistée)
    this._clA = s.aero.clAf + s.aero.clAr;
    // --- groupe motopropulseur ---------------------------------------------------------------------------
    const e = s.engine;
    this.wIdle = e.idle * Math.PI / 30;
    this.wRed = e.redline * Math.PI / 30;
    this.wE = this.wIdle;
    this.gear = 0; this.gearTarget = 0; this.shiftTimer = 0; this.sinceShift = 10; this.engage = 1; this.locked = false;
    this.boost = 0; this.limiter = false; this.Te = 0; this.Tc = 0; this.thrEff = 0; this.brkEff = 0; this.revHold = 0;
    this.steerAngle = 0;       // angle de braquage « centre » (rad, + gauche)
    this.tcsActive = 0; this.tcsLevel = 1; this.absActive = 0; this.fuelCut = false;
    this.rpm = e.idle; this.speed = 0; this.vFwd = 0; this.vLat = 0; this.latG = 0; this.lonG = 0;
    this.damage = 0; this.lastImpact = 0; this.airborne = 0; this.flipped = 0; this.onGround = 4;
    this.slideAngle = 0; this.yawRate = 0; this.odometer = 0;
    this._gs = new GroundSample();
    this._axPrev = 0; this._ayPrev = 0; this._azPrev = 0;

    // --- points de collision (repère corps) ----------------------------------------------------------------
    const d = s.dims, hl = d.len / 2, hw = d.wid / 2 * 0.94;
    const yb = -s.cgHeight + 0.10, yt = -s.cgHeight + d.hgt;
    this.cpts = [
      [hw, yb, hl * 0.97], [-hw, yb, hl * 0.97], [hw, yb, -hl * 0.97], [-hw, yb, -hl * 0.97],
      [hw, yt * 0.92, hl * 0.55], [-hw, yt * 0.92, hl * 0.55], [hw, yt * 0.92, -hl * 0.6], [-hw, yt * 0.92, -hl * 0.6],
      [0, yb, hl * 0.9], [0, yb, -hl * 0.9], [0, yt, -hl * 0.1],
    ];
    // sphères de collision latérale (murs / autres voitures)
    const sr = hw * 0.95;
    this.sphR = sr;
    const zf = hl - sr * 0.85;
    this.sph = [[0, 0.12, zf], [0, 0.12, zf * 0.35], [0, 0.12, -zf * 0.35], [0, 0.12, -zf]];
    this.boundR = hl + 0.5;
  }

  // ---- pose -----------------------------------------------------------------------------------------------
  /** Place la voiture sur le sol, orientée selon `heading` (rad ; 0 = +Z, + vers +X ) à la hauteur de repos. */
  reset(x, z, heading, speed = 0, y = null) {
    const g = this._gs;
    this.world.ground(x, z, g);
    // base orthonormée : haut = normale du sol, avant = cap projeté
    let ux = g.nx, uy = g.ny, uz = g.nz;
    let fx = Math.sin(heading), fz = Math.cos(heading), fy = 0;
    const d = fx * ux + fy * uy + fz * uz;
    fx -= ux * d; fy -= uy * d; fz -= uz * d;
    const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
    // gauche = haut × avant
    let lx = uy * fz - uz * fy, ly = uz * fx - ux * fz, lz = ux * fy - uy * fx;
    this._setRot(lx, ux, fx, ly, uy, fy, lz, uz, fz);
    this.px = x; this.pz = z;
    this.py = y !== null ? y : g.h + this.spec.cgHeight + 0.02;
    this.vx = fx * speed; this.vy = fy * speed; this.vz = fz * speed;
    this.wx = this.wy = this.wz = 0;
    for (const w of this.wheels) { w.omega = speed / this.R; w.spin = 0; w.L = this.spec.susp.restLen; w.Fs = 0; w.Fz = 0; w.contact = false; w.skid = 0; w.steer = 0; }
    this.steerAngle = 0;
    this.gear = speed > 1 ? 2 : 1; if (this.spec.drivetrain.type === 'EV') this.gear = 1;
    this.gearTarget = this.gear; this.shiftTimer = 0; this.engage = 1; this.locked = false; this.boost = 0;
    this.wE = Math.max(this.wIdle, Math.abs(this._ratio()) * speed / this.R);
    this.damage = 0; this.flipped = 0; this.airborne = 0;
    this._savePrev();
    this._rotFromQ();
  }

  _setRot(r00, r01, r02, r10, r11, r12, r20, r21, r22) {
    // matrice → quaternion
    const t = r00 + r11 + r22;
    let qx, qy, qz, qw;
    if (t > 0) { const s = Math.sqrt(t + 1) * 2; qw = 0.25 * s; qx = (r21 - r12) / s; qy = (r02 - r20) / s; qz = (r10 - r01) / s; }
    else if (r00 > r11 && r00 > r22) { const s = Math.sqrt(1 + r00 - r11 - r22) * 2; qw = (r21 - r12) / s; qx = 0.25 * s; qy = (r01 + r10) / s; qz = (r02 + r20) / s; }
    else if (r11 > r22) { const s = Math.sqrt(1 + r11 - r00 - r22) * 2; qw = (r02 - r20) / s; qx = (r01 + r10) / s; qy = 0.25 * s; qz = (r12 + r21) / s; }
    else { const s = Math.sqrt(1 + r22 - r00 - r11) * 2; qw = (r10 - r01) / s; qx = (r02 + r20) / s; qy = (r12 + r21) / s; qz = 0.25 * s; }
    const l = Math.hypot(qx, qy, qz, qw);
    this.qx = qx / l; this.qy = qy / l; this.qz = qz / l; this.qw = qw / l;
  }

  _rotFromQ() {
    const x = this.qx, y = this.qy, z = this.qz, w = this.qw;
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    this.r00 = 1 - 2 * (yy + zz); this.r01 = 2 * (xy - wz); this.r02 = 2 * (xz + wy);
    this.r10 = 2 * (xy + wz); this.r11 = 1 - 2 * (xx + zz); this.r12 = 2 * (yz - wx);
    this.r20 = 2 * (xz - wy); this.r21 = 2 * (yz + wx); this.r22 = 1 - 2 * (xx + yy);
    // vitesse angulaire monde
    this.owx = this.r00 * this.wx + this.r01 * this.wy + this.r02 * this.wz;
    this.owy = this.r10 * this.wx + this.r11 * this.wy + this.r12 * this.wz;
    this.owz = this.r20 * this.wx + this.r21 * this.wy + this.r22 * this.wz;
  }

  _savePrev() {
    this.ppx = this.px; this.ppy = this.py; this.ppz = this.pz;
    this.pqx = this.qx; this.pqy = this.qy; this.pqz = this.qz; this.pqw = this.qw;
  }
  savePrev() { this._savePrev(); }

  // ---- outils ----------------------------------------------------------------------------------------------
  /** Rotation d'un vecteur local → monde (écrit dans out[0..2]). */
  toWorld(x, y, z, out) {
    out[0] = this.r00 * x + this.r01 * y + this.r02 * z;
    out[1] = this.r10 * x + this.r11 * y + this.r12 * z;
    out[2] = this.r20 * x + this.r21 * y + this.r22 * z;
  }
  toLocal(x, y, z, out) {
    out[0] = this.r00 * x + this.r10 * y + this.r20 * z;
    out[1] = this.r01 * x + this.r11 * y + this.r21 * z;
    out[2] = this.r02 * x + this.r12 * y + this.r22 * z;
  }
  _addForce(fx, fy, fz, px, py, pz) {
    this.Fx += fx; this.Fy += fy; this.Fz += fz;
    const rx = px - this.px, ry = py - this.py, rz = pz - this.pz;
    this.Tx += ry * fz - rz * fy; this.Ty += rz * fx - rx * fz; this.Tz += rx * fy - ry * fx;
  }
  /** Impulsion monde J appliquée au point monde p. */
  applyImpulse(jx, jy, jz, px, py, pz) {
    const m = 1 / this.mass;
    this.vx += jx * m; this.vy += jy * m; this.vz += jz * m;
    const rx = px - this.px, ry = py - this.py, rz = pz - this.pz;
    const tx = ry * jz - rz * jy, ty = rz * jx - rx * jz, tz = rx * jy - ry * jx;
    // couple monde → corps
    const bx = this.r00 * tx + this.r10 * ty + this.r20 * tz;
    const by = this.r01 * tx + this.r11 * ty + this.r21 * tz;
    const bz = this.r02 * tx + this.r12 * ty + this.r22 * tz;
    this.wx += bx / this.Ix; this.wy += by / this.Iy; this.wz += bz / this.Iz;
    this.owx = this.r00 * this.wx + this.r01 * this.wy + this.r02 * this.wz;
    this.owy = this.r10 * this.wx + this.r11 * this.wy + this.r12 * this.wz;
    this.owz = this.r20 * this.wx + this.r21 * this.wy + this.r22 * this.wz;
  }
  /** Masse effective le long de n au point r (corps + rotation). */
  effMass(nx, ny, nz, rx, ry, rz) {
    const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
    const bx = (this.r00 * cx + this.r10 * cy + this.r20 * cz) / this.Ix;
    const by = (this.r01 * cx + this.r11 * cy + this.r21 * cz) / this.Iy;
    const bz = (this.r02 * cx + this.r12 * cy + this.r22 * cz) / this.Iz;
    const wxw = this.r00 * bx + this.r01 * by + this.r02 * bz;
    const wyw = this.r10 * bx + this.r11 * by + this.r12 * bz;
    const wzw = this.r20 * bx + this.r21 * by + this.r22 * bz;
    const k = 1 / this.mass + ((wyw * rz - wzw * ry) * nx + (wzw * rx - wxw * rz) * ny + (wxw * ry - wyw * rx) * nz);
    return 1 / k;
  }

  // ---- pas de simulation ----------------------------------------------------------------------------------------
  /** Phase 1 : forces + intégration des vitesses. */
  update(dt) {
    this._rotFromQ();
    this.Fx = 0; this.Fy = -this.mass * G; this.Fz = 0; this.Tx = 0; this.Ty = 0; this.Tz = 0;
    const vf = this.vx * this.r02 + this.vy * this.r12 + this.vz * this.r22;
    this.vFwd = vf;
    this.vLat = this.vx * this.r00 + this.vy * this.r10 + this.vz * this.r20;
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    this.sinceShift += dt;

    this._controls(dt);
    let nContact = 0;
    for (let i = 0; i < 4; i++) { this._wheelGeometry(this.wheels[i]); if (this.wheels[i].contact) nContact++; }
    this.onGround = nContact;
    this.absActive = 0;
    this.airborne = nContact === 0 ? this.airborne + dt : 0;
    this._suspension();
    for (let i = 0; i < 4; i++) this._wheelSlip(this.wheels[i]);
    this._driveline(dt);
    for (let i = 0; i < 4; i++) this._wheelDynamics(this.wheels[i], dt);
    this._aero();
    this._integrateVelocity(dt);
    // indicateurs
    this.rpm = this.wE * 30 / Math.PI;
    const ax = (this.vx - this._axPrev) / dt, ay = (this.vy - this._ayPrev) / dt, az = (this.vz - this._azPrev) / dt;
    this._axPrev = this.vx; this._ayPrev = this.vy; this._azPrev = this.vz;
    const k = Math.min(1, dt * 12);
    this.latG += ((ax * this.r00 + ay * this.r10 + az * this.r20) / G - this.latG) * k;
    this.lonG += ((ax * this.r02 + ay * this.r12 + az * this.r22) / G - this.lonG) * k;
    this.yawRate = this.owy;
    const sp = Math.hypot(this.vx, this.vz);
    this.slideAngle = sp > 3 ? Math.atan2(this.vLat, Math.max(Math.abs(vf), 0.1)) * (vf >= 0 ? 1 : -1) : 0;
    this.flipped = this.r11 < 0.25 ? this.flipped + dt : 0;
    this.odometer += this.speed * dt;
  }

  /** Phase 3 : intégration des positions. */
  integrate(dt) {
    this.px += this.vx * dt; this.py += this.vy * dt; this.pz += this.vz * dt;
    const h = 0.5 * dt, wx = this.wx, wy = this.wy, wz = this.wz;
    const qx = this.qx, qy = this.qy, qz = this.qz, qw = this.qw;
    this.qx = qx + h * (qw * wx + qy * wz - qz * wy);
    this.qy = qy + h * (qw * wy + qz * wx - qx * wz);
    this.qz = qz + h * (qw * wz + qx * wy - qy * wx);
    this.qw = qw + h * (-qx * wx - qy * wy - qz * wz);
    const l = 1 / Math.hypot(this.qx, this.qy, this.qz, this.qw);
    this.qx *= l; this.qy *= l; this.qz *= l; this.qw *= l;
    // rotation des roues (rendu)
    for (let i = 0; i < 4; i++) { const w = this.wheels[i]; w.spin += w.omega * dt; if (w.spin > 1e4) w.spin -= 1e4; else if (w.spin < -1e4) w.spin += 1e4; }
  }

  // ---- commandes / boîte ------------------------------------------------------------------------------------------
  _ratio() {
    const gb = this.spec.gearbox;
    const g = this.shiftTimer > 0 ? 0 : this.gear;
    if (g === 0) return 0;
    if (g < 0) return -gb.reverse * gb.final;
    return gb.ratios[g - 1] * gb.final;
  }

  /** Vitesse de lacet maximale tenable à la vitesse vs (m/s) : a_lat = μ·(g + appui) / v, avec l'adhérence actuelle du sol. */
  maxYawRate(vs) {
    let grip = 0, gc = 0;
    for (let i = 0; i < 4; i++) { const w = this.wheels[i]; if (w.contact) { grip += w.grip; gc++; } }
    grip = (gc ? grip / gc : 1) * this.gripScale;
    const aCap = 0.93 * this._muLat * grip * (G + 0.5 * RHO * this._clA * vs * vs / this.mass);
    return aCap / Math.max(Math.abs(vs), 4);
  }

  _controls(dt) {
    const s = this.spec, inp = this.input, a = this.assist, gb = s.gearbox;
    const ev = s.drivetrain.type === 'EV' || gb.ratios.length === 1;
    const vf = this.vFwd;
    let thr = clamp(inp.throttle, 0, 1), brk = clamp(inp.brake, 0, 1);
    // --- marche arrière automatique : la pédale de frein devient accélérateur à l'arrêt
    if (a.automatic && a.autoReverse) {
      if (this.gear >= 0 && this.shiftTimer <= 0) {
        if (brk > 0.1 && thr < 0.05 && vf < 0.7) { this.revHold += dt; if (this.revHold > 0.12) { this.gear = -1; this.gearTarget = -1; this.revHold = 0; } }
        else this.revHold = 0;
      } else if (this.gear < 0) {
        if (thr > 0.1 && brk < 0.05 && vf > -0.7) { this.gear = 1; this.gearTarget = 1; }
      }
    }
    if (this.gear < 0) { const t = thr; thr = brk; brk = t; }
    // --- ABS / TCS (calculés par roue plus bas) ; ici accélérateur effectif
    // antipatinage : niveau filtré (coupure rapide, reprise lente) pour éviter les cycles limites
    if (a.tcs) {
      let kmax = 0;
      for (let i = 0; i < 4; i++) { const w = this.wheels[i]; if (w.driven && w.contact && w.kappa > kmax) kmax = w.kappa; }
      const tgt = clamp(1 - (kmax - 0.15) / 0.08, 0.12, 1);
      const rate = tgt < this.tcsLevel ? dt / 0.03 : dt / 0.22;
      this.tcsLevel += (tgt - this.tcsLevel) * Math.min(1, rate);
      this.tcsActive = this.tcsLevel < 0.92 && thr > 0.2 ? 1 : 0;
    } else { this.tcsLevel = 1; this.tcsActive = 0; }
    this.thrEff = thr * (0.3 + 0.7 * this.tcsLevel);
    this.brkEff = brk;
    // --- direction : angle cible, limité en vitesse, avec Ackermann plus bas
    const lock = s.steer.maxAngle;
    const v = Math.abs(vf);
    const sens = a.steerSpeed;
    const fac = 1 / (1 + sens * Math.pow(v / s.steer.vRef, 1.4));
    let target = -clamp(inp.steer, -1, 1) * lock * fac;
    // --- direction assistée : l'entrée (clavier tout-ou-rien, manette) commande la VITESSE DE LACET visée, bornée par l'adhérence
    //     disponible (a_lat ≈ μ·(g + appui)), puis l'angle de roues est calculé (modèle vélo) et corrigé par la vitesse de lacet mesurée.
    //     À basse vitesse on revient à une commande directe de l'angle (manœuvres, stationnement).
    if (a.steerAssist > 0) {
      const vs = vf >= 0 ? Math.max(vf, 2) : Math.min(vf, -2);
      const wMax = this.maxYawRate(vs);
      const wt = -clamp(inp.steer, -1, 1) * wMax;
      let dA = Math.atan(s.wheelbase * wt / vs) + 0.55 * (s.wheelbase / Math.max(Math.abs(vs), 6)) * (wt - this.wy) * Math.sign(vs);
      dA = clamp(dA, -lock, lock);
      const blend = a.steerAssist * (v < 3 ? 0 : v > 10 ? 1 : (v - 3) / 7);
      target = target + (dA - target) * blend;
    }
    // contre-braquage assisté : aligne les roues sur la direction de la vitesse quand l'arrière glisse
    if (a.counterSteer > 0 && v > 6) {
      const beta = this.slideAngle; // + : la vitesse pointe à gauche de l'axe de la voiture → braquer à gauche (+)
      const cs = clamp(beta * 1.1, -lock * 0.8, lock * 0.8) * a.counterSteer * (1 - 0.85 * a.steerAssist);
      if (Math.abs(beta) > 0.1) target = clamp(target + cs, -lock, lock);
    }
    const rate = s.steer.rate * (1 + 0.6 * (1 - fac));
    const d = clamp(target - this.steerAngle, -rate * dt, rate * dt);
    this.steerAngle += d;
    // Ackermann
    const L = s.wheelbase, T = s.trackF;
    const sa = this.steerAngle;
    const t = Math.tan(Math.abs(sa));
    const inner = Math.atan(L * t / (L - T / 2 * t)), outer = Math.atan(L * t / (L + T / 2 * t));
    const ack = s.steer.ackermann;
    const inn = Math.abs(sa) + (inner - Math.abs(sa)) * ack, out = Math.abs(sa) + (outer - Math.abs(sa)) * ack;
    if (sa >= 0) { this.wheels[0].steer = inn; this.wheels[1].steer = out; }
    else { this.wheels[0].steer = -out; this.wheels[1].steer = -inn; }
    this.wheels[2].steer = 0; this.wheels[3].steer = 0;

    // --- boîte de vitesses
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) { this.gear = this.gearTarget; this.engage = 0; this.shiftTimer = 0; }
    } else if (!ev) {
      this._gearLogic(dt, thr);
    }
    if (this.engage < 1) this.engage = Math.min(1, this.engage + dt / gb.engageTime);
    inp.shift = 0;
  }

  _gearLogic(dt, thr) {
    const gb = this.spec.gearbox, n = gb.ratios.length;
    const wheelW = this._avgDrivenOmega();
    const g = this.gear;
    if (g >= 1) {
      const rpmW = Math.abs(wheelW) * gb.ratios[g - 1] * gb.final * 30 / Math.PI;
      const red = this.spec.engine.redline;
      if (this.assist.automatic) {
        if (this.sinceShift > gb.minShiftGap) {
          const up = red * (gb.upBase + gb.upThr * thr);
          if (g < n && rpmW > up) return this._shift(g + 1);
          if (g > 1) {
            const lowerRpm = rpmW * gb.ratios[g - 2] / gb.ratios[g - 1];
            const down = red * (gb.downBase);
            if (rpmW < down) return this._shift(g - 1);
            if (thr > 0.8 && lowerRpm < red * 0.9 && rpmW < red * gb.kickdown && this.sinceShift > gb.minShiftGap * 1.6) return this._shift(g - 1);
          }
        }
      } else if (this.input.shift !== 0) {
        const t = g + (this.input.shift > 0 ? 1 : -1);
        if (t >= 1 && t <= n) return this._shift(t);
      }
    }
    if (!this.assist.automatic && this.input.shift !== 0) {
      if (g === 0 && this.input.shift > 0) return this._shift(1);
      if (g === 1 && this.input.shift < 0 && Math.abs(this.vFwd) < 2) return this._shift(0);
      if (g === -1 && this.input.shift > 0) return this._shift(0);
      if (g === 0 && this.input.shift < 0) return this._shift(-1);
    }
  }
  _shift(t) {
    const gb = this.spec.gearbox;
    this.gearTarget = t;
    this.shiftTimer = gb.shiftTime;
    this.sinceShift = 0; this.locked = false;
  }
  _avgDrivenOmega() {
    let s = 0, c = 0;
    for (let i = 0; i < 4; i++) if (this.wheels[i].driven) { s += this.wheels[i].omega * this.share[i]; c += this.share[i]; }
    return c > 0 ? s / c : 0;
  }

  // ---- roues : géométrie / contact ----------------------------------------------------------------------------------
  _wheelGeometry(w) {
    const g = this._gs, R = this.R;
    // point d'ancrage monde
    const rx = this.r00 * w.mx + this.r01 * w.my + this.r02 * w.mz;
    const ry = this.r10 * w.mx + this.r11 * w.my + this.r12 * w.mz;
    const rz = this.r20 * w.mx + this.r21 * w.my + this.r22 * w.mz;
    const Px = this.px + rx, Py = this.py + ry, Pz = this.pz + rz;
    w.mwx = Px; w.mwy = Py; w.mwz = Pz; w.rx = rx; w.ry = ry; w.rz = rz;
    const ayx = this.r01, ayy = this.r11, ayz = this.r21;
    const maxD = this.lMax + R;
    w.contact = false;
    if (ayy < 0.15) { w.L = this.lMax; w.Fs = 0; w.Fz = 0; w.comp = this.spec.susp.restLen - w.L; return; }
    // intersection rayon (−Y corps) / sol : 2 itérations
    this.world.ground(Px, Pz, g);
    let t = (Py - g.h) / ayy;
    for (let it = 0; it < 2; it++) {
      const qx = Px - ayx * t, qy = Py - ayy * t, qz = Pz - ayz * t;
      this.world.ground(qx, qz, g);
      t += (qy - g.h) / ayy;
    }
    // sol « mou » : on retient le dernier échantillon (au point d'impact)
    if (t < maxD) {
      w.contact = true;
      w.cx = Px - ayx * t; w.cy = Py - ayy * t; w.cz = Pz - ayz * t;
      w.nx = g.nx; w.ny = g.ny; w.nz = g.nz;
      w.surf = g.surf; w.grip = g.grip; w.rr = g.rr;
      w.L = t - R;
      // vitesse de compression : vitesse du point d'ancrage le long du rayon
      const vmx = this.vx + this.owy * rz - this.owz * ry;
      const vmy = this.vy + this.owz * rx - this.owx * rz;
      const vmz = this.vz + this.owx * ry - this.owy * rx;
      w.rate = -(vmx * ayx + vmy * ayy + vmz * ayz); // >0 : compression (le point d'ancrage descend vers le sol)
    } else {
      w.L = this.lMax; w.rate = 0;
    }
    w.comp = this.spec.susp.restLen - w.L;
  }

  _suspension() {
    const sus = this.spec.susp, W = this.wheels;
    // barres anti-roulis
    const arbF = sus.arbF * (W[0].comp - W[1].comp), arbR = sus.arbR * (W[2].comp - W[3].comp);
    const arb = [arbF, -arbF, arbR, -arbR];
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      if (!w.contact) { w.Fs = 0; w.Fz = 0; continue; }
      let F = w.k * (w.lFree - w.L);
      const Lstop = this.lMin + 0.03;
      if (w.L < Lstop) F += sus.kStop * (Lstop - w.L);
      F += (w.rate > 0 ? w.cBump : w.cReb) * w.rate;
      F += arb[i];
      if (F < 0) F = 0;
      const Fmax = this.mass * G * 3.2;
      if (F > Fmax) F = Fmax;
      w.Fs = F; w.Fz = F;
      // la suspension pousse le châssis le long de l'axe Y du corps, au point d'ancrage
      this._addForce(this.r01 * F, this.r11 * F, this.r21 * F, w.mwx, w.mwy, w.mwz);
    }
  }

  _wheelSlip(w) {
    if (!w.contact || w.Fz <= 0) { w.fxU = 0; w.fyU = 0; w.sat = 0; w.kappa = 0; w.tanA = 0; w.fMaxX = 0; w.Kx = 0; w.Ky = 0; return; }
    const R = this.R;
    // axes de la roue : avant braqué projeté sur le plan du sol
    const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
    let fx = sn * this.r00 + cs * this.r02, fy = sn * this.r10 + cs * this.r12, fz = sn * this.r20 + cs * this.r22;
    const d = fx * w.nx + fy * w.ny + fz * w.nz;
    fx -= w.nx * d; fy -= w.ny * d; fz -= w.nz * d;
    const fl = 1 / Math.hypot(fx, fy, fz); fx *= fl; fy *= fl; fz *= fl;
    // gauche = n × f
    const lx = w.ny * fz - w.nz * fy, ly = w.nz * fx - w.nx * fz, lz = w.nx * fy - w.ny * fx;
    w.fx_ = fx; w.fy_ = fy; w.fz_ = fz; w.lx_ = lx; w.ly_ = ly; w.lz_ = lz;
    // vitesse du point de contact
    const rx = w.cx - this.px, ry = w.cy - this.py, rz = w.cz - this.pz;
    const vx = this.vx + this.owy * rz - this.owz * ry;
    const vy = this.vy + this.owz * rx - this.owx * rz;
    const vz = this.vz + this.owx * ry - this.owy * rx;
    w.vLong = vx * fx + vy * fy + vz * fz;
    w.vLat = vx * lx + vy * ly + vz * lz;
    const sx = w.omega * R - w.vLong;
    const av = Math.abs(w.vLong);
    w.kappa = sx / Math.max(av, 0.55);
    w.tanA = w.vLat / Math.max(av, 0.45);
    const tire = w.tire, gr = w.grip * this.gripScale;
    tire.force(w.kappa, w.tanA, w.Fz, gr);
    const f0x = tire.fx, f0y = tire.fy, sat = tire.sat;
    w.fxU = f0x; w.fyU = f0y; w.sat = sat;
    w.fMaxX = tire.muAt(w.Fz) * tire.muX * gr * w.Fz;
    // raideurs (dérivées de la force par rapport à la vitesse de glissement) pour la résolution semi-implicite
    tire.force(w.kappa + 0.01, w.tanA, w.Fz, gr);
    w.Kx = Math.max(0, (tire.fx - f0x) / 0.01) / Math.max(av, 0.55);
    tire.force(w.kappa, w.tanA + 0.01, w.Fz, gr);
    w.Ky = Math.min(0, (tire.fy - f0y) / 0.01) / Math.max(av, 0.45);
  }

  // ---- groupe motopropulseur ----------------------------------------------------------------------------------------
  _engineTorque() {
    const e = this.spec.engine;
    const w = this.wE, rpm = w * 30 / Math.PI;
    let thr = this.thrEff;
    const ev = this.spec.drivetrain.type === 'EV';
    // synchronisation du régime sur le futur rapport (coupure d'allumage / talon-pointe automatiques)
    let matchT = null;
    if (!ev && (this.shiftTimer > 0 || this.engage < 1)) {
      const tg = this.shiftTimer > 0 ? this.gearTarget : this.gear;
      if (tg !== 0) {
        const gb = this.spec.gearbox;
        const rr = tg < 0 ? gb.reverse * gb.final : gb.ratios[tg - 1] * gb.final;
        const wT = Math.abs(rr * this._avgDrivenOmega());
        const base = interp(e.torque, rpm);
        matchT = clamp((wT - w) * 3.0, -260, base * 0.9);
      }
    }
    // turbo
    if (e.turbo) {
      const tgt = thr * clamp((rpm - e.turbo.minRpm) / (e.turbo.fullRpm - e.turbo.minRpm), 0, 1);
      const tau = tgt > this.boost ? e.turbo.lag : e.turbo.lag * 0.6;
      this.boost += (tgt - this.boost) * Math.min(1, this._dt / tau);
    }
    let T;
    if (ev) {
      // couple constant jusqu'à la vitesse de base puis puissance constante
      const wb = e.basePower / e.maxTorque;
      const tmax = Math.min(e.maxTorque, e.basePower / Math.max(w, 1));
      const regen = (1 - thr) * e.regen * (w > 5 ? 1 : 0) * clamp(w / (e.regenFade), 0, 1);
      T = tmax * thr - regen;
      if (rpm > e.redline) T = Math.min(T, 0) - 80;
      this.fuelCut = rpm > e.redline;
    } else {
      const base = interp(e.torque, rpm);
      T = base * thr * (1 + (e.turbo ? e.turbo.gain * this.boost : 0));
      const loss = e.frictionBase + e.frictionSlope * w;
      T -= loss * (1 - 0.35 * thr);
      if (this.limiter) { if (rpm < e.redline - 120) this.limiter = false; }
      else if (rpm >= e.redline) this.limiter = true;
      if (this.limiter) T = -loss;
      this.fuelCut = this.limiter;
      if (matchT !== null) { T = matchT; this.fuelCut = matchT < 0; }
      // régulation du ralenti
      if (thr < 0.12 && w < this.wIdle) T += clamp((this.wIdle - w) * e.idleGain, 0, e.idleMax);
    }
    return T;
  }

  _driveline(dt) {
    this._dt = dt;
    const s = this.spec, e = s.engine, W = this.wheels;
    const ev = s.drivetrain.type === 'EV';
    const Ie = e.inertia, Iw = s.wheelInertia, R = this.R;
    const ratio = this._ratio();
    const eta = s.gearbox.efficiency;
    const Te = this._engineTorque();
    this.Te = Te;
    for (let i = 0; i < 4; i++) W[i].Td = 0;
    if (ratio === 0 || this.engage <= 0.001 && ev) {
      // point mort / changement de rapport : le moteur tourne librement
      this.Tc = 0; this.locked = false;
      this.wE = Math.max(ev ? 0 : this.wIdle * 0.6, this.wE + dt * Te / Ie);
      return;
    }
    // régime « imposé » par les roues
    let wIn = 0, sumSt = 0, sumS2 = 0;
    for (let i = 0; i < 4; i++) {
      const sh = this.share[i]; if (sh === 0) continue;
      wIn += sh * W[i].omega;
      sumS2 += sh * sh / Iw;
      sumSt += sh * (-R * W[i].fxU) / Iw;
    }
    wIn *= ratio;
    // capacité d'embrayage : morsure progressive au démarrage (jamais de reptation à l'arrêt)
    let bite = 1;
    if (!ev) {
      const wr = this.wE * 30 / Math.PI;
      if (Math.abs(this.vFwd) < 6) bite = Math.pow(clamp((wr - (e.idle + 150)) / (e.launchRpm - e.idle - 150), 0, 1), 2.4);
    }
    let Tcap = e.clutchCap * this.engage * bite;
    // départ arrêté : l'embrayage ne transmet jamais plus que ce que les pneus peuvent encaisser (antipatinage de départ)
    if (this.assist.tcs && !ev && Math.abs(this.vFwd) < 22) {
      let fm = 0;
      for (let i = 0; i < 4; i++) if (this.share[i] > 0 && W[i].contact) fm += W[i].fMaxX * this.share[i] * 2 * 0.5;
      const lim = 1.02 * fm * 2 * R / (Math.abs(ratio) * eta);
      // (fm est la moyenne pondérée → somme des forces = 2 × fm pour 2 roues motrices)
      if (lim < Tcap) Tcap = lim;
    }
    // couple qui synchronise exactement moteur et roues à la fin du pas (implicite → stable), borné par la capacité
    const den = 1 / Ie + ratio * ratio * sumS2;
    const TcSync = ((this.wE - wIn) / Math.max(dt, 0.03) + Te / Ie - ratio * sumSt) / den;
    let Tc = TcSync > Tcap ? Tcap : TcSync < -Tcap ? -Tcap : TcSync;
    if (ev) Tc = TcSync * (this.engage > 0.98 ? 1 : this.engage);
    this.locked = Tc === TcSync;
    this.wE = Math.max(ev ? 0 : this.wIdle * 0.5, this.wE + dt * (Te - Tc) / Ie);
    this.Tc = Tc;
    const Tw = Tc * ratio * (Tc * ratio > 0 ? eta : 1 / eta);
    for (let i = 0; i < 4; i++) W[i].Td = this.share[i] * Tw;
  }

  // ---- dynamique des roues + forces pneu ---------------------------------------------------------------------------------
  _wheelDynamics(w, dt) {
    const s = this.spec, R = this.R, Iw = s.wheelInertia;
    // freins (couple de friction) avec ABS
    const front = w.front;
    let brakeT = this.brkEff * (front ? s.brakes.maxF : s.brakes.maxR);
    if (this.assist.abs && w.contact && this.brkEff > 0.05 && w.Fz > 0 && Math.abs(w.vLong) > 2.0) {
      const k = -w.kappa;
      const f = clamp(1 - (k - 0.115) / 0.06, 0.12, 1);
      w.absF += (f - w.absF) * Math.min(1, dt * (f < w.absF ? 90 : 35));
      if (f < 0.97) this.absActive = 1;
    } else w.absF += (1 - w.absF) * Math.min(1, dt * 60);
    brakeT *= w.absF;
    if (!front) brakeT += this.input.handbrake * s.brakes.handbrake;
    const rrT = w.contact ? (s.rollingRes + w.rr) * w.Fz * R : 0;
    w.brakeT = brakeT;
    w.Tfric = brakeT + rrT;
    // différentiel à glissement limité : couple d'accouplement entre roues d'un même essieu
    let Tlsd = 0;
    if (w.driven) {
      const dtype = front ? s.drivetrain.diffF : s.drivetrain.diffR;
      if (dtype && dtype.preload > 0) {
        const o = this.wheels[w.i ^ 1];
        const lim = dtype.preload + dtype.power * Math.abs(w.Td + o.Td);
        const c = clamp(dtype.k * (w.omega - o.omega), -lim, lim);
        Tlsd = -c;
      }
    }
    const Td = w.Td + Tlsd;
    let Fx = 0, Fy = 0;
    if (w.contact && w.Fz > 0) {
      const sx = w.omega * R - w.vLong;
      const sg = w.omega > 0 ? 1 : w.omega < 0 ? -1 : 0;
      const mEff = Math.max(w.Fz / G, 15);
      // longitudinal : F' = (F0 + K c1) / (1 + K A)  (Euler arrière linéarisé : stable pour toute raideur)
      let pinned = false;
      if (w.omega === 0) {
        // roue immobilisée par les freins : seule la masse de la voiture répond à la force du pneu
        const Fp = w.fxU / (1 + w.Kx * dt / mEff);
        if (Math.abs(Fp * R - Td) <= w.Tfric) { Fx = Fp; pinned = true; }
      }
      if (!pinned) {
        const A = dt * (R * R / Iw + 1 / mEff);
        const c1 = (R * dt / Iw) * (Td - sg * w.Tfric);
        Fx = (w.fxU + w.Kx * c1) / (1 + w.Kx * A);
        // sécurité : jamais plus que la force qui annule le glissement en un pas
        const Fzero = (sx + c1) / A;
        if (Fx * sx > 0 && Math.abs(Fx) > Math.abs(Fzero)) Fx = Fzero * sx > 0 ? Fzero : 0;
      }
      // latéral : F' = F0 / (1 − K dt/m)  (K < 0)
      Fy = w.fyU / (1 - w.Ky * dt / mEff);
      const Fymax = 0.5 * mEff * Math.abs(w.vLat) / dt;
      if (Math.abs(Fy) > Fymax) Fy = sign(Fy) * Fymax;
      // pas de force quand la voiture est quasi à l'arrêt, sans frein ni commande, sur pente douce : gérée par la clamp
      w.Fx = Fx; w.Fy = Fy;
      // glissement visible (fumée / traces)
      const sp = Math.hypot(w.vLong, w.vLat);
      const slide = Math.max(Math.abs(w.kappa) / 0.16, Math.abs(w.tanA) / 0.22);
      w.skid = clamp((slide - 1) * 0.9, 0, 1) * clamp(sp / 4, 0, 1) * (w.Fz > 600 ? 1 : 0);
      // force sur la voiture au point d'application relevé (centre de roulis)
      const px = w.cx + this.r01 * w.rcH, py = w.cy + this.r11 * w.rcH, pz = w.cz + this.r21 * w.rcH;
      this._addForce(Fx * w.fx_ + Fy * w.lx_, Fx * w.fy_ + Fy * w.ly_, Fx * w.fz_ + Fy * w.lz_, px, py, pz);
    } else { w.Fx = 0; w.Fy = 0; w.skid = 0; }
    // intégration de la vitesse de roue
    w.omega += dt / Iw * (Td - Fx * R);
    const df = dt * w.Tfric / Iw;
    if (w.omega > df) w.omega -= df; else if (w.omega < -df) w.omega += df; else w.omega = 0;
    if (w.omega > 3000) w.omega = 3000; else if (w.omega < -3000) w.omega = -3000;
  }

  _aero() {
    const a = this.spec.aero;
    const vx = this.vx, vy = this.vy, vz = this.vz;
    // vitesse dans le repère corps
    const bx = this.r00 * vx + this.r10 * vy + this.r20 * vz;
    const by = this.r01 * vx + this.r11 * vy + this.r21 * vz;
    const bz = this.r02 * vx + this.r12 * vy + this.r22 * vz;
    const q = 0.5 * RHO;
    const draft = this.draft || 0;   // aspiration (0..1) : dans le sillage d'une voiture, moins de traînée mais aussi moins d'appui
    const fbx = -q * a.cdAy * Math.abs(bx) * bx, fby = -q * a.cdAz * Math.abs(by) * by, fbz = -q * a.cdAx * Math.abs(bz) * bz * (1 - 0.38 * draft);
    const fwx = this.r00 * fbx + this.r01 * fby + this.r02 * fbz;
    const fwy = this.r10 * fbx + this.r11 * fby + this.r12 * fbz;
    const fwz = this.r20 * fbx + this.r21 * fby + this.r22 * fbz;
    // appliqué au centre de pression (latéral : en arrière du CG, stabilise le lacet)
    const cpz = a.cpZ;
    const px = this.px + this.r02 * cpz, py = this.py + this.r12 * cpz, pz = this.pz + this.r22 * cpz;
    this._addForce(fwx, fwy, fwz, px, py, pz);
    // appui aérodynamique (le long de −Y corps), réparti avant / arrière
    const dyn = q * bz * bz * (1 - 0.22 * draft);
    const df = dyn * (a.clAf + a.clAr);
    if (df > 0) {
      const ff = dyn * a.clAf, fr = dyn * a.clAr;
      const zf = this.a * 0.9, zr = -this.b * 0.9;
      this._addForce(-this.r01 * ff, -this.r11 * ff, -this.r21 * ff, this.px + this.r02 * zf, this.py + this.r12 * zf, this.pz + this.r22 * zf);
      this._addForce(-this.r01 * fr, -this.r11 * fr, -this.r21 * fr, this.px + this.r02 * zr, this.py + this.r12 * zr, this.pz + this.r22 * zr);
    }
  }

  _integrateVelocity(dt) {
    const im = dt / this.mass;
    this.vx += this.Fx * im; this.vy += this.Fy * im; this.vz += this.Fz * im;
    // couple monde → corps
    const tbx = this.r00 * this.Tx + this.r10 * this.Ty + this.r20 * this.Tz;
    const tby = this.r01 * this.Tx + this.r11 * this.Ty + this.r21 * this.Tz;
    const tbz = this.r02 * this.Tx + this.r12 * this.Ty + this.r22 * this.Tz;
    const wx = this.wx, wy = this.wy, wz = this.wz, Ix = this.Ix, Iy = this.Iy, Iz = this.Iz;
    this.wx += dt * (tbx - (wy * Iz * wz - wz * Iy * wy)) / Ix;
    this.wy += dt * (tby - (wz * Ix * wx - wx * Iz * wz)) / Iy;
    this.wz += dt * (tbz - (wx * Iy * wy - wy * Ix * wx)) / Iz;
  }

  // ---- accès pratiques pour rendu / HUD -----------------------------------------------------------------------------------
  get kmh() { return this.speed * 3.6; }
  get gearLabel() { return this.gear < 0 ? 'R' : this.gear === 0 ? 'N' : String(this.gear); }
}
