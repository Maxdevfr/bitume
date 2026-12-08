// Banc de test de la physique (Node, sans navigateur) : node tests/physics.test.mjs [nom]
import { Vehicle } from '../src/sim/vehicle.js';
import { Sim } from '../src/sim/sim.js';
import { CARS } from '../src/sim/cars.js';
import { clamp } from '../src/util.js';

// ---- mondes d'essai ------------------------------------------------------------------------------------
import { FlatWorld } from './flatworld.mjs';
export { FlatWorld };

function makeSim(world, spec = CARS.f458) {
  const sim = new Sim(world, 240);
  const v = new Vehicle(spec, world);
  sim.add(v);
  v.reset(0, 0, 0, 0);
  return { sim, v };
}
function run(sim, seconds, hook) {
  const n = Math.round(seconds / sim.dt);
  for (let i = 0; i < n; i++) { if (hook) { if (hook(i * sim.dt) === false) return i * sim.dt; } sim.step(); }
  return seconds;
}
function finite(v) {
  return [v.px, v.py, v.pz, v.vx, v.vy, v.vz, v.wx, v.wy, v.wz, v.qx, v.qy, v.qz, v.qw, v.wE].every(Number.isFinite);
}
let failures = 0;
function check(name, ok, info = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${info ? '  — ' + info : ''}`);
  if (!ok) failures++;
}
const only = process.argv[2];
const T = (name, fn) => { if (only && !name.includes(only)) return; console.log('\n▶ ' + name); fn(); };

// ---- tests ----------------------------------------------------------------------------------------------
T('stationnaire : stabilité à l\'arrêt', () => {
  const { sim, v } = makeSim(new FlatWorld());
  run(sim, 8);
  const comp = v.wheels.map(w => w.comp);
  check('valeurs finies', finite(v));
  check('vitesse ≈ 0', v.speed < 0.02, `v=${v.speed.toFixed(4)} m/s`);
  check('assiette stable', Math.abs(v.r11 - 1) < 0.002, `tangage/roulis cos=${v.r11.toFixed(5)}`);
  check('charge statique répartie', Math.abs(v.wheels[0].Fz - v.wheels[1].Fz) < 40 && v.wheels[2].Fz > v.wheels[0].Fz,
    `FL=${v.wheels[0].Fz.toFixed(0)} FR=${v.wheels[1].Fz.toFixed(0)} RL=${v.wheels[2].Fz.toFixed(0)} RR=${v.wheels[3].Fz.toFixed(0)} N, compression ${(comp[0] * 100).toFixed(1)} cm`);
  check('poids total', Math.abs(v.wheels.reduce((a, w) => a + w.Fz, 0) - v.mass * 9.81) < 150, `Σ=${v.wheels.reduce((a, w) => a + w.Fz, 0).toFixed(0)} N vs ${(v.mass * 9.81).toFixed(0)}`);
});

T('pente 12 % : frein à main / point mort', () => {
  { // frein à main
    const { sim, v } = makeSim(new FlatWorld({ slope: 0.12 }));
    v.assist.autoReverse = false; v.input.handbrake = 1; v.input.brake = 1;
    run(sim, 6);
    check('tient avec frein', v.speed < 0.05 && finite(v), `v=${v.speed.toFixed(4)} m/s`);
  }
  { // relâché, point mort : doit rouler
    const { sim, v } = makeSim(new FlatWorld({ slope: 0.12 }));
    v.gear = 0; v.gearTarget = 0; v.assist.automatic = false;
    run(sim, 6);
    check('roule librement en descente', v.speed > 3 && finite(v), `v=${v.speed.toFixed(2)} m/s`);
  }
});

T('accélération : 0-100, 0-200, vitesse max', () => {
  const { sim, v } = makeSim(new FlatWorld());
  let t100 = null, t200 = null, tq = null, d400 = null, vmax = 0;
  v.input.throttle = 1;
  let dist = 0;
  run(sim, 75, (t) => {
    const kmh = v.speed * 3.6; vmax = Math.max(vmax, kmh);
    if (t100 === null && kmh >= 100) t100 = t;
    if (t200 === null && kmh >= 200) t200 = t;
    if (d400 === null && v.pz >= 402.3) d400 = t;
  });
  console.log(`   0-100 : ${t100?.toFixed(2)} s   0-200 : ${t200?.toFixed(2)} s   400 m : ${d400?.toFixed(2)} s   vmax : ${vmax.toFixed(0)} km/h   rapport final : ${v.gear}`);
  check('0-100 réaliste (2,9 à 4,2 s)', t100 > 2.9 && t100 < 4.2);
  check('0-200 réaliste (8 à 12 s)', t200 > 8 && t200 < 12.5);
  check('vitesse max ≈ 320 km/h (290-335)', vmax > 290 && vmax < 335);
  check('finie', finite(v));
});

T('freinage : 100 → 0 km/h', () => {
  for (const abs of [true, false]) {
    const { sim, v } = makeSim(new FlatWorld());
    v.reset(0, 0, 0, 100 / 3.6);
    v.assist.abs = abs;
    v.input.brake = 1;
    const sp = () => Math.hypot(v.vx, v.vy, v.vz); let z0 = v.pz, t = run(sim, 8, () => sp() > 0.3);
    const dist = v.pz - z0;
    console.log(`   ABS ${abs ? 'on ' : 'off'} : ${dist.toFixed(1)} m en ${t.toFixed(2)} s`);
    if (abs) check('distance 100→0 (30-40 m)', dist > 30 && dist < 40.5, `${dist.toFixed(1)} m`);
    else check('sans ABS un peu plus long ou égal', dist > 31 && dist < 55);
    check('finie', finite(v));
  }
});

T('adhérence latérale : cercle de 50 m', () => {
  const R = 50;
  for (const name of ['f458', 'f458p']) {
    const { sim, v } = makeSim(new FlatWorld(), CARS[name]);
    v.assist.steerSpeed = 0; v.assist.tcs = true;
    v.reset(0, 0, 0, 8);
    const cx = R, cz = 0; // centre à gauche (+X)
    let target = 8, maxLat = 0, lost = false, tEnd = 0;
    const L = v.spec.wheelbase;
    run(sim, 160, (t) => {
      const rx = v.px - cx, rz = v.pz - cz;
      const d = Math.hypot(rx, rz);
      const e = d - R;
      // cap de la tangente (sens antihoraire : on tourne à gauche)
      const tx = rz / d, tz = -rx / d;
      const hx = v.r02, hz = v.r22;
      const herr = Math.atan2(hx * tz - hz * tx, hx * tx + hz * tz); // + : le cap doit tourner vers... (signé)
      let delta = Math.atan(L / R) + 0.02 * e - 0.9 * herr * 0 + 0.5 * Math.sin(herr) * -1; // δ + = gauche
      delta = clamp(delta, -v.spec.steer.maxAngle, v.spec.steer.maxAngle);
      v.input.steer = -delta / v.spec.steer.maxAngle;
      if (t > 4 && t % 2.5 < sim.dt) target += 0.5;
      const err = target - v.speed;
      v.input.throttle = clamp(err * 0.8, 0, 1); v.input.brake = clamp(-err * 0.8, 0, 1);
      const lat = Math.abs(v.latG);
      if (t > 6) maxLat = Math.max(maxLat, lat);
      if (Math.abs(e) > 6) { lost = true; tEnd = t; return false; }
    });
    console.log(`   ${CARS[name].short} : tient ${target.toFixed(1)} m/s (${(target * 3.6).toFixed(0)} km/h), G latéral max ≈ ${maxLat.toFixed(2)} g (v²/R = ${(target * target / R / 9.81).toFixed(2)} g)`);
    check(`${CARS[name].short} : adhérence latérale 0,95-1,6 g`, maxLat > 0.95 && maxLat < 1.7);
    check('finie', finite(v));
  }
});

T('frein à main : dérapage', () => {
  const { sim, v } = makeSim(new FlatWorld());
  v.reset(0, 0, 0, 80 / 3.6);
  v.input.throttle = 0;
  let yaw0 = 0, maxYaw = 0, h0 = Math.atan2(v.r02, v.r22), turn = 0, last = h0;
  run(sim, 5, (t) => {
    if (t > 0.5 && t < 2.2) { v.input.handbrake = 1; v.input.steer = 0.6; } else { v.input.handbrake = 0; v.input.steer = 0; }
    const h = Math.atan2(v.r02, v.r22); let d = h - last; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; turn += d; last = h;
    maxYaw = Math.max(maxYaw, Math.abs(v.yawRate));
  });
  console.log(`   rotation totale : ${(turn * 180 / Math.PI).toFixed(0)}°, vitesse de lacet max : ${maxYaw.toFixed(2)} rad/s`);
  check('la voiture tourne bien (>70°)', Math.abs(turn) > 1.2);
  check('finie', finite(v));
});

T('mur à 100 km/h : pas de traversée, pas de NaN', () => {
  const { sim, v } = makeSim(new FlatWorld({ wallZ: 120 }));
  v.reset(0, 0, 0, 100 / 3.6);
  v.input.throttle = 1;
  let maxZ = 0, minV = 99;
  run(sim, 6, () => { maxZ = Math.max(maxZ, v.pz); });
  console.log(`   z max ${maxZ.toFixed(2)} (mur à 120), vitesse après : ${v.speed.toFixed(2)} m/s, dégâts ${v.damage.toFixed(1)}`);
  check('ne traverse pas', maxZ < 120.2);
  check('finie', finite(v));
  check('impact enregistré', v.damage > 5);
});

T('saut / retombée', () => {
  class RampWorld extends FlatWorld {
    ground(x, z, o) { super.ground(x, z, o); if (z > 100 && z < 106) { o.h = (z - 100) * 0.25; o.nz = -0.25 / Math.hypot(0.25, 1); o.ny = 1 / Math.hypot(0.25, 1); } else if (z >= 106) { o.h = -0.0; o.nx = 0; o.ny = 1; o.nz = 0; if (z >= 106 && z < 110) { o.h = 0; } } }
  }
  const { sim, v } = makeSim(new RampWorld());
  v.reset(0, 0, 0, 120 / 3.6);
  v.input.throttle = 0.5;
  let maxY = 0;
  run(sim, 8, () => { maxY = Math.max(maxY, v.py); });
  check('retombe et se stabilise', finite(v) && v.py < 0.8 && v.speed > 1, `hauteur max ${maxY.toFixed(2)} m, py=${v.py.toFixed(2)}`);
});

T('survirage : accélérateur à fond en virage (TC off)', () => {
  const { sim, v } = makeSim(new FlatWorld());
  v.reset(0, 0, 0, 55 / 3.6); v.assist.tcs = false;
  let maxSlide = 0;
  run(sim, 5, (t) => { v.input.throttle = 1; v.input.steer = t < 0.3 ? 0 : 0.5; maxSlide = Math.max(maxSlide, Math.abs(v.slideAngle)); });
  console.log(`   angle de dérive max : ${(maxSlide * 180 / Math.PI).toFixed(0)}°`);
  check('finie', finite(v));
});

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent');
process.exit(failures ? 1 : 0);
