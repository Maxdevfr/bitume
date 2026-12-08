// Pilotes IA : ligne de course à courbure minimale + profil de vitesse + poursuite pure + évitement.
import { clamp, wrapAngle, lerp } from '../util.js';
import { G, RHO } from './vehicle.js';

/** Ligne de course d'un circuit, pour une voiture donnée (adhérence, freinage, puissance). */
/** Géométrie de la ligne de course (indépendante de la voiture) : mise en cache sur le circuit. */
export function racingLineGeometry(track, margin = 2.2) {
  if (track._lineGeom && track._lineGeom.margin === margin) return track._lineGeom;
  const N = track.n, ds = track.ds;
  const off = new Float64Array(N);
  const px = new Float64Array(N), pz = new Float64Array(N);
  const maxOff = (i) => Math.max(0, track.halfW[i] - margin);
  // minimisation de la courbure : descente de gradient sur l'énergie Σ|Δ²p|² (opérateur bi-harmonique),
  // avec les décalages bornés par la largeur de piste → trajectoire « large-apex-large » naturelle
  const K = 6;
  const d2x = new Float64Array(N), d2z = new Float64Array(N);
  for (let it = 0; it < 3200; it++) {
    for (let i = 0; i < N; i++) { px[i] = track.x[i] + track.tz[i] * off[i]; pz[i] = track.z[i] - track.tx[i] * off[i]; }
    for (let i = 0; i < N; i++) {
      const a = (i - K + N) % N, b = (i + K) % N;
      d2x[i] = px[a] - 2 * px[i] + px[b]; d2z[i] = pz[a] - 2 * pz[i] + pz[b];
    }
    for (let i = 0; i < N; i++) {
      const a = (i - K + N) % N, b = (i + K) % N;
      const gx = d2x[a] - 2 * d2x[i] + d2x[b], gz = d2z[a] - 2 * d2z[i] + d2z[b];
      const g = gx * track.tz[i] + gz * -track.tx[i];
      off[i] = clamp(off[i] - 0.055 * g, -maxOff(i), maxOff(i));
    }
  }
  for (let i = 0; i < N; i++) { px[i] = track.x[i] + track.tz[i] * off[i]; pz[i] = track.z[i] - track.tx[i] * off[i]; }
  const kap = new Float64Array(N), ks = new Float64Array(N), th = new Float64Array(N);
  for (let i = 0; i < N; i++) { const b = (i + 1) % N, a = (i - 1 + N) % N; th[i] = Math.atan2(px[b] - px[a], pz[b] - pz[a]); }
  for (let i = 0; i < N; i++) { const b = (i + 2) % N, a = (i - 2 + N) % N; ks[i] = wrapAngle(th[b] - th[a]) / (4 * ds); kap[i] = Math.abs(ks[i]); }
  return (track._lineGeom = { margin, off, px, pz, curv: kap, curvS: ks, heading: th });
}

/** Ligne de course d'un circuit, pour une voiture donnée (adhérence, freinage, puissance). */
export class RacingLine {
  constructor(track, spec, opts = {}) {
    const N = track.n, ds = track.ds;
    this.track = track; this.n = N; this.ds = ds;
    const geo = racingLineGeometry(track, opts.margin ?? 2.2);
    this.off = geo.off; this.px = geo.px; this.pz = geo.pz; this.curv = geo.curv; this.curvS = geo.curvS; this.heading = geo.heading;
    const kap = this.curv;
    // profil de vitesse
    const mass = spec.mass, rear = spec.tireR, front = spec.tireF;
    const muY = 0.5 * (rear.mu * rear.muY + front.mu * front.muY);
    const muX = 0.5 * (rear.mu * rear.muX + front.mu * front.muX);
    const clA = spec.aero.clAf + spec.aero.clAr;
    const skill = (opts.skill ?? 0.93) * 0.86;   // part de l'adhérence limite réellement utilisée (marge de sécurité)
    const vTop = opts.vTop ?? 95;
    const v = this.speed = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const k = Math.max(kap[i], 1e-5);
      // v² k = mu (g + 0.5 rho clA v² / m)  →  v² (k − mu rho clA /(2m)) = mu g
      const den = k - muY * skill * RHO * clA / (2 * mass);
      let vc = den > 1e-6 ? Math.sqrt(muY * skill * G / den) : vTop;
      v[i] = Math.min(vc, vTop);
    }
    const aBrake0 = muX * G * 0.82 * skill, cdA = spec.aero.cdAx;
    const P = opts.power ?? 300000;
    for (let it = 0; it < 3; it++) {
      for (let i = N * 2 - 1; i >= 0; i--) {              // freinage (vers l'arrière), avec cercle de friction
        const a = i % N, b = (a + 1) % N;
        const vb = v[b];
        const aero = 0.5 * RHO * vb * vb / mass;
        const aMax = (muX * G + muX * aero * clA * 0.9) * skill;
        const aLat = vb * vb * kap[b];
        const free = Math.sqrt(Math.max(aMax * aMax - aLat * aLat, (0.12 * aMax) ** 2));
        const decel = 0.9 * free + aero * cdA;
        const lim = Math.sqrt(vb * vb + 2 * decel * ds);
        if (v[a] > lim) v[a] = lim;
      }
      for (let i = 0; i < N * 2; i++) {                    // accélération (vers l'avant)
        const a = i % N, b = (a + 1) % N;
        const va = Math.max(v[a], 6);
        const aero = 0.5 * RHO * va * va / mass;
        const aMax = (muX * G + muX * aero * clA * 0.9) * skill;
        const aLat = va * va * kap[a];
        const free = Math.sqrt(Math.max(aMax * aMax - aLat * aLat, 0));
        const acc = Math.min(free * 0.92, P / (mass * va)) - aero * cdA;
        const lim = Math.sqrt(va * va + 2 * Math.max(acc, 0.2) * ds);
        if (v[b] > lim) v[b] = lim;
      }
    }
  }
  posAt(i, out) { out[0] = this.px[i % this.n]; out[1] = this.pz[i % this.n]; return out; }
}

const _t = [0, 0];

export class AIDriver {
  /**
   * @param {object} world   monde (world.track)
   * @param {Vehicle} veh
   * @param {RacingLine} line
   * @param {object} o  { skill: 0.7..1, aggression: 0..1 }
   */
  constructor(world, veh, line, o = {}) {
    this.world = world; this.track = world.track; this.veh = veh; this.line = line;
    this.skill = o.skill ?? 0.9;
    this.aggr = o.aggression ?? 0.5;
    this.idx = 0; this.s = 0; this.u = 0;
    this.latOff = 0;       // décalage de dépassement (m)
    this.stuck = 0; this.offTrack = 0; this.needsRespawn = false;
    this.q = { i: 0, t: 0, u: 0, d: 0, tx: 0, tz: 1, s: 0 };
    this.enabled = true; this.launch = true;
    veh.assist.steerSpeed = 0; veh.assist.steerAssist = 0; veh.assist.counterSteer = 0; veh.assist.abs = true; veh.assist.tcs = true; veh.assist.automatic = true; veh.assist.autoReverse = false;
    this.cornerScale = 1.0;
  }

  /** Mise à jour des commandes ; others = autres véhicules {veh, s, u}. */
  update(dt, others) {
    const v = this.veh, tr = this.track, line = this.line, N = tr.n;
    if (!this.enabled) return;
    const inp = v.input;
    const speed = Math.max(v.vFwd, 0);
    // position sur la piste
    if (tr.nearest(v.px, v.pz, this.q, 120)) { this.idx = this.q.i; this.s = this.q.s; this.u = this.q.u; }
    const i0 = this.idx;
    // --- évitement
    let vLimit = 1e9, wantOff = 0;
    if (others) {
      for (let k = 0; k < others.length; k++) {
        const o = others[k]; if (o.veh === v) continue;
        let ds = o.s - this.s; if (ds < -tr.length / 2) ds += tr.length; else if (ds > tr.length / 2) ds -= tr.length;
        if (ds > 1 && ds < 32) {
          const lat = o.u - this.u;
          if (Math.abs(lat) < 3.6) {
            const room = tr.halfW[i0] - 2.2;
            const side = lat > 0 ? -1 : 1;           // dépasser du côté libre
            wantOff = clamp(side * 3.4, -room, room) * (0.6 + 0.4 * this.aggr);
            const gap = ds - 5;
            vLimit = Math.min(vLimit, o.veh.speed + Math.max(0, gap) * (1.2 - 0.6 * this.aggr));
          }
        }
      }
    }
    this.latOff += clamp(wantOff - this.latOff, -dt * 2.2, dt * 2.2);
    // --- direction : contrôleur de Stanley sur la ligne de course + anticipation de courbure
    const heading = Math.atan2(v.r02, v.r22);
    const ib0 = Math.floor(i0 + (0.12 * speed) / tr.ds) % N;      // point de référence légèrement devant
    const ln = line;
    const lx = ln.px[ib0] + tr.tz[ib0] * this.latOff, lz = ln.pz[ib0] - tr.tx[ib0] * this.latOff;
    // erreur latérale signée (+ : la ligne est à gauche de la voiture)
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const e = (lx - v.px) * fz + (lz - v.pz) * -fx;               // composante sur la normale gauche (fz, -fx)
    const psi = wrapAngle(ln.heading[ib0] - heading);              // + : la ligne tourne à gauche par rapport au cap
    const kS = ln.curvS[(ib0 + Math.floor(0.25 * speed / tr.ds)) % N];
    const dff = Math.atan(v.spec.wheelbase * kS) + 0.0015 * speed * speed * kS;
    let delta = dff + psi + Math.atan(1.6 * e / (speed + 3));
    delta = clamp(delta, -v.spec.steer.maxAngle, v.spec.steer.maxAngle);
    inp.steer = clamp(-delta / v.spec.steer.maxAngle, -1, 1);
    // --- vitesse : freinage anticipé (décélération requise pour atteindre le profil plus loin) + régulation
    const sNow = line.speed[i0] * this.cornerScale;
    const la = 22 + 0.55 * speed;                                   // distance d'anticipation (m)
    const iLa = Math.floor(i0 + la / tr.ds) % N;
    let vMin = 1e9;                                                 // plus petite vitesse permise sur la fenêtre
    let aReq = 0;
    for (let j = 1; j <= 8; j++) {                                  // fenêtre glissante : on cherche le goulot le plus contraignant
      const idx = (i0 + Math.floor(j * la / 8 / tr.ds)) % N;
      const dist = j * la / 8;
      const vp = line.speed[idx] * this.cornerScale;
      const a = (v.speed * v.speed - vp * vp) / (2 * dist);
      if (a > aReq) aReq = a;
      if (vp < vMin) vMin = vp;
    }
    let vt = Math.min(sNow, vMin * 1.0, vLimit);
    // adhérence déjà utilisée en virage → moins de freinage disponible
    const latUse = clamp(Math.abs(v.latG) / 1.1, 0, 0.95);
    const brkCap = Math.sqrt(1 - latUse * latUse);
    if (this.launch && v.speed < 8) { inp.throttle = 1; inp.brake = 0; }
    else {
      this.launch = false;
      const over = v.speed - sNow;
      if (aReq > 0.5 || over > 1.0) {
        const need = Math.max(aReq, over * 1.5) / 12;                // pédale ≈ décélération / 12 m/s²
        inp.brake = clamp(need * 1.05, 0, brkCap);
        inp.throttle = 0;
      } else {
        inp.brake = 0;
        const err = Math.min(sNow, vLimit) - v.speed;
        inp.throttle = clamp(0.35 + err * 0.5, 0, 1);
        if (aReq > 0.15) inp.throttle = Math.min(inp.throttle, 0.15);   // on lève avant de freiner
      }
    }
    inp.handbrake = 0;
    // --- anomalies : bloqué / hors piste / retourné
    if (v.speed < 1.2 && !this.waiting) this.stuck += dt; else this.stuck = 0;
    this.offTrack = this.q.d > tr.halfW[i0] + 28 ? this.offTrack + dt : 0;
    if (this.stuck > 4 || this.offTrack > 3 || v.flipped > 2.5) this.needsRespawn = true;
  }
}
