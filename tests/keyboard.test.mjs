// Jouabilité au clavier : un « pilote clavier » (direction tout-ou-rien lissée comme dans input.js, pédales avec rampes)
// suit la ligne de course à une allure raisonnable. Vérifie que la direction a assez d'autorité dans tous les virages.
import { World } from '../src/sim/world.js';
import { Vehicle } from '../src/sim/vehicle.js';
import { Sim } from '../src/sim/sim.js';
import { CARS } from '../src/sim/cars.js';
import { RacingLine } from '../src/sim/ai.js';
import { clamp, wrapAngle } from '../src/util.js';

const world = await World.create();
const tr = world.track;
let fails = 0;
const check = (n, ok, i = '') => { console.log(`   ${ok ? '✔' : '✘'} ${n}${i ? ' — ' + i : ''}`); if (!ok) fails++; };

for (const id of (process.argv[2] ? [process.argv[2]] : ['f458', 'f458p', 'cx1'])) {
  const spec = CARS[id];
  console.log(`\n▶ ${spec.name} — pilote « clavier »`);
  const sim = new Sim(world, 240); const v = new Vehicle(spec, world); sim.add(v);
  const slot = world.gridSlot(0); v.reset(slot.x, slot.z, slot.heading, 0);
  v.assist.steerSpeed = 1.0; v.assist.counterSteer = 0.35; v.assist.steerAssist = process.env.NOASSIST ? 0 : 0.9; v.assist.abs = true; v.assist.tcs = true;
  const line = new RacingLine(tr, spec, { skill: 0.82, power: (spec.engine.basePower ?? 400000) * 0.8 });
  const q = { i: 0, t: 0, u: 0, d: 0, tx: 0, tz: 1, s: 0 };
  let kS = 0, kT = 0, kB = 0, prevS = slot.s, total = -((tr.length - slot.s) % tr.length), off = 0, hits = 0, lapT = null, t = 0, steerMax = 0;
  const FR = 1 / 60;  // le clavier est lu à la fréquence d'affichage
  let acc = 0;
  for (let step = 0; step < 240 * 260 && lapT === null; step++) {
    sim.step(); t += sim.dt; acc += sim.dt;
    if (acc >= FR) {
      acc -= FR;
      tr.nearest(v.px, v.pz, q, 150);
      let d = q.s - prevS; if (d > tr.length / 2) d -= tr.length; else if (d < -tr.length / 2) d += tr.length; total += d; prevS = q.s;
      const i0 = q.i, N = tr.n, speed = Math.max(v.vFwd, 0);
      // consigne de direction (Stanley) → équivalent « entrée clavier » tout-ou-rien
      const heading = Math.atan2(v.r02, v.r22);
      const ib0 = (i0 + Math.floor(0.14 * speed / tr.ds)) % N;
      const e = (line.px[ib0] - v.px) * Math.cos(heading) + (line.pz[ib0] - v.pz) * -Math.sin(heading);
      const psi = wrapAngle(line.heading[ib0] - heading);
      const kk = line.curvS[(ib0 + Math.floor(0.25 * speed / tr.ds)) % N];
      const fac = 1 / (1 + 1.0 * Math.pow(speed / spec.steer.vRef, 1.4));
      let want;
      if (v.assist.steerAssist > 0 && speed > 10) {
        // pilote « humain » : anticipe la courbure de la ligne, corrige doucement le cap et l'écart latéral (vitesse de lacet demandée)
        const wd = speed * kk + 1.3 * (psi + 0.8 * Math.atan(0.5 * e / (speed + 4)));
        want = clamp(-wd / v.maxYawRate(speed), -3, 3);
      } else {
        const delta = Math.atan(spec.wheelbase * kk) + 0.0015 * speed * speed * kk + psi + Math.atan(1.6 * e / (speed + 3));
        want = clamp(-delta / (spec.steer.maxAngle * fac), -3, 3);
      }
      steerMax = Math.max(steerMax, Math.abs(want));
      const key = Math.abs(want) > 0.18 ? Math.sign(want) : 0;            // touche appuyée ou non
      const vk = 1 / (1 + speed / 45), up = 2.6 * (0.45 + 0.55 * vk), down = 4.2;
      if (key !== 0) { const toward = Math.sign(key) !== Math.sign(kS) && kS !== 0 ? down * 1.5 : up; kS += clamp(key - kS, -toward * FR, toward * FR); }
      else kS += clamp(-kS, -down * FR, down * FR);
      // vitesse : profil × 0,95, pédales à rampes
      const ia = (i0 + Math.floor((4 + speed * 0.28) / tr.ds)) % N;
      const vt = line.speed[ia] * 0.95;
      const err = vt - v.speed;
      const tgtT = err > 0 ? clamp(0.3 + err * 0.5, 0, 1) : 0, tgtB = err < -1.2 ? clamp((-err - 0.6) * 0.3, 0, 1) : 0;
      kT += clamp(tgtT - kT, -9 * FR, 6 * FR); kB += clamp(tgtB - kB, -10 * FR, 7 * FR);
      v.input.steer = kS; v.input.throttle = kT; v.input.brake = kB; v.input.handbrake = 0;
      if (q.d > tr.halfW[i0] + 1.3) off += FR;
      if (v.lastImpact > 2.5) { hits++; v.lastImpact = 0; }
      if (total >= tr.length) lapT = t;
      if (v.flipped > 2) break;
    }
  }
  console.log(`   tour en ${lapT ? lapT.toFixed(1) + ' s' : '— (non terminé)'} · hors piste ${off.toFixed(1)} s · impacts ${hits} · entrée « idéale » max ${steerMax.toFixed(2)}`);
  check('tour terminé au clavier', lapT !== null);
  check('reste sur la piste (< 25 s sur kerbs/dégagements)', off < 25);
  check('direction suffisante (entrée idéale < 1,15)', steerMax < 1.15, `max ${steerMax.toFixed(2)}`);
}
console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
process.exit(fails ? 1 : 0);
