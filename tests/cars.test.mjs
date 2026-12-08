// Comparaison de toutes les voitures : accélération, vitesse de pointe, freinage, adhérence latérale. node tests/cars.test.mjs
import { Vehicle } from '../src/sim/vehicle.js';
import { Sim } from '../src/sim/sim.js';
import { CAR_LIST } from '../src/sim/cars.js';
import { FlatWorld } from './flatworld.mjs';
import { clamp } from '../src/util.js';

// bornes attendues par défaut (supervoitures) ; les compactes ont les leurs
const BOUNDS = { av1: { vmax: [310, 360] }, sk70: { t100: [4.0, 7.5], vmax: [200, 260], brake: [32, 50], lat: [0.8, 1.35] } };
const bnd = (spec) => ({ t100: [2.2, 4.8], vmax: [280, 340], brake: [24, 42], lat: [0.9, 1.6], ...(BOUNDS[spec.id] || {}) });
let fails = 0;
const check = (n, ok, i = '') => { console.log(`   ${ok ? '✔' : '✘'} ${n}${i ? ' — ' + i : ''}`); if (!ok) fails++; };
const mk = (spec) => { const w = new FlatWorld(); const sim = new Sim(w, 240); const v = new Vehicle(spec, w); sim.add(v); v.reset(0, 0, 0, 0); return { sim, v }; };
const finite = (v) => [v.px, v.py, v.pz, v.vx, v.vy, v.vz, v.wx, v.wy, v.wz, v.wE].every(Number.isFinite);

for (const spec of CAR_LIST) {
  console.log(`\n▶ ${spec.name} (${spec.drivetrain.type}, ${spec.mass} kg)`);
  // accélération
  { const { sim, v } = mk(spec); v.input.throttle = 1; let t100 = null, t200 = null, vmax = 0;
    for (let i = 0; i < 240 * 80; i++) { sim.step(); const k = v.speed * 3.6; vmax = Math.max(vmax, k); if (t100 === null && k >= 100) t100 = i / 240; if (t200 === null && k >= 200) t200 = i / 240; }
    console.log(`   0-100 : ${t100?.toFixed(2)} s · 0-200 : ${t200?.toFixed(2)} s · vitesse max : ${vmax.toFixed(0)} km/h`);
    { const b = bnd(spec); check(`0-100 entre ${b.t100[0]} et ${b.t100[1]} s`, t100 > b.t100[0] && t100 < b.t100[1]); check(`vitesse max ${b.vmax[0]}-${b.vmax[1]} km/h`, vmax > b.vmax[0] && vmax < b.vmax[1]); } check('finie', finite(v)); }
  // freinage
  { const { sim, v } = mk(spec); v.reset(0, 0, 0, 100 / 3.6); v.input.brake = 1; const z0 = v.pz; let n = 0;
    while (Math.hypot(v.vx, v.vy, v.vz) > 0.3 && n++ < 240 * 8) sim.step();
    const d = v.pz - z0; console.log(`   100-0 : ${d.toFixed(1)} m`); { const b = bnd(spec); check(`freinage ${b.brake[0]}-${b.brake[1]} m`, d > b.brake[0] && d < b.brake[1]); } }
  // adhérence latérale (cercle de 50 m)
  { const R = 50, { sim, v } = mk(spec); v.assist.steerSpeed = 0; v.reset(0, 0, 0, 8); let target = 8, maxLat = 0;
    for (let k = 0; k < 240 * 160; k++) {
      const t = k / 240; const rx = v.px - R, rz = v.pz, d = Math.hypot(rx, rz), e = d - R;
      const tx = rz / d, tz = -rx / d, herr = Math.atan2(v.r02 * tz - v.r22 * tx, v.r02 * tx + v.r22 * tz);
      let delta = Math.atan(v.spec.wheelbase / R) + 0.02 * e - 0.5 * Math.sin(herr);
      delta = clamp(delta, -v.spec.steer.maxAngle, v.spec.steer.maxAngle); v.input.steer = -delta / v.spec.steer.maxAngle;
      if (t > 4 && t % 2.5 < sim.dt) target += 0.5;
      const err = target - v.speed; v.input.throttle = clamp(err * 0.8, 0, 1); v.input.brake = clamp(-err * 0.8, 0, 1);
      if (t > 6) maxLat = Math.max(maxLat, Math.abs(v.latG));
      sim.step(); if (Math.abs(e) > 6) break; }
    console.log(`   cercle 50 m : tient ${(target * 3.6).toFixed(0)} km/h · ${maxLat.toFixed(2)} g`); { const b = bnd(spec); check(`adhérence ${b.lat[0]}-${b.lat[1]} g`, maxLat > b.lat[0] && maxLat < b.lat[1]); } check('finie', finite(v)); }
}
console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
process.exit(fails ? 1 : 0);
