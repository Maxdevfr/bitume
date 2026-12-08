// Voitures pilotées ailleurs (autre joueur, ou IA de l'hôte) : leur état arrive ~30 fois par seconde. La physique locale
// ne les simule pas ; elle les prolonge entre deux messages et les garde solides pour les collisions.

const r3 = (v) => Math.round(v * 1000) / 1000;
const WHEEL = 6, HEAD = 27;
export const STATE_LEN = HEAD + 4 * WHEEL;

/** État d'une voiture locale → tableau de nombres (l'indice 0 est l'identifiant de la voiture). */
export function encodeCar(r) {
  const v = r.veh;
  const a = [r.cid, r3(v.px), r3(v.py), r3(v.pz), v.qx, v.qy, v.qz, v.qw, r3(v.vx), r3(v.vy), r3(v.vz), r3(v.wx), r3(v.wy), r3(v.wz),
    r3(v.steerAngle), Math.round(v.rpm), v.gear, r3(v.input.throttle), r3(v.brkEff), r3(v.input.handbrake), r3(v.boost), v.fuelCut ? 1 : 0,
    r3(r.total), r.lapsDone, r.finished ? r3(r.finishTime) : -1, r.bestLap === null ? -1 : r3(r.bestLap), r.invalid ? 1 : 0];
  for (const w of v.wheels) a.push(r3(w.L), r3(w.steer), r3(w.omega), w.contact ? 1 : 0, r3(w.skid), w.surf | 0);
  return a;
}

export const validState = (a) => Array.isArray(a) && a.length === STATE_LEN && typeof a[0] === 'string' && a.every((x, i) => i === 0 || Number.isFinite(x));

/** Transforme un coureur en voiture « reçue ». */
export function makeRemote(r) {
  const v = r.veh;
  r.remote = true; r.net = null;
  v.kinematic = true;
  let s = null, age = 0;
  r.receive = (a) => {
    const first = !s;
    s = a; age = 0;
    r.net = { total: a[22], laps: a[23], finishTime: a[24], best: a[25] };
    if (first || Math.hypot(a[1] - v.px, a[3] - v.pz) > 6) {   // arrivée ou voiture replacée : pas de glissade à l'écran
      v.px = a[1]; v.py = a[2]; v.pz = a[3]; v.qx = a[4]; v.qy = a[5]; v.qz = a[6]; v.qw = a[7];
      v.wx = v.wy = v.wz = 0; v._rotFromQ(); v.savePrev();
    }
  };
  v.drive = (dt) => {
    if (!s) return;
    age += dt;
    const lost = age > 0.6, t = Math.min(age, 0.15), k = Math.min(1, dt * 14);
    v.vx = lost ? 0 : s[8]; v.vy = lost ? 0 : s[9]; v.vz = lost ? 0 : s[10];
    v.px += v.vx * dt; v.py += v.vy * dt; v.pz += v.vz * dt;
    v.px += (s[1] + v.vx * t - v.px) * k; v.py += (s[2] + v.vy * t - v.py) * k; v.pz += (s[3] + v.vz * t - v.pz) * k;
    v.wx = lost ? 0 : s[11]; v.wy = lost ? 0 : s[12]; v.wz = lost ? 0 : s[13];
    const sign = v.qx * s[4] + v.qy * s[5] + v.qz * s[6] + v.qw * s[7] < 0 ? -1 : 1;
    let x = v.qx + (s[4] * sign - v.qx) * k, y = v.qy + (s[5] * sign - v.qy) * k, z = v.qz + (s[6] * sign - v.qz) * k, w = v.qw + (s[7] * sign - v.qw) * k;
    const l = Math.hypot(x, y, z, w) || 1;
    v.qx = x / l; v.qy = y / l; v.qz = z / l; v.qw = w / l;
    v._rotFromQ();
    v.speed = Math.hypot(v.vx, v.vy, v.vz); v.vFwd = v.vx * v.r02 + v.vy * v.r12 + v.vz * v.r22;
    v.steerAngle = s[14]; v.rpm = s[15]; v.gear = s[16]; v.input.throttle = s[17]; v.thrEff = s[17]; v.brkEff = s[18]; v.input.handbrake = s[19];
    v.boost = s[20]; v.fuelCut = !!s[21]; v.locked = true;
    for (let i = 0; i < 4; i++) {
      const wh = v.wheels[i], o = HEAD + i * WHEEL, drop = wh.my - s[o] - v.R;
      wh.L = s[o]; wh.steer = s[o + 1]; wh.omega = lost ? 0 : s[o + 2]; wh.contact = !!s[o + 3]; wh.skid = s[o + 4]; wh.surf = s[o + 5];
      wh.spin = (wh.spin + wh.omega * dt) % 1e4;
      wh.cx = v.px + v.r00 * wh.mx + v.r01 * drop + v.r02 * wh.mz;
      wh.cy = v.py + v.r10 * wh.mx + v.r11 * drop + v.r12 * wh.mz;
      wh.cz = v.pz + v.r20 * wh.mx + v.r21 * drop + v.r22 * wh.mz;
      wh.lx_ = v.r00; wh.lz_ = v.r20;
    }
  };
}
