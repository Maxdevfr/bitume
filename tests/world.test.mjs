// Test du monde + IA : génère le monde, vérifie le relief de la route, fait faire un tour à une IA.
import { World } from '../src/sim/world.js';
import { Vehicle } from '../src/sim/vehicle.js';
import { buildSplits, splitAt } from '../src/sim/splits.js';
import { Sim } from '../src/sim/sim.js';
import { CARS } from '../src/sim/cars.js';
import { RacingLine, AIDriver } from '../src/sim/ai.js';
import { TRACK_LIST, trackDef } from '../src/sim/tracks.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// sans TRACK=<id> : relance le test pour chaque circuit du catalogue
if (!process.env.TRACK) {
  let bad = 0;
  for (const d of TRACK_LIST) {
    console.log(`\n════ circuit « ${d.name} » ════`);
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, TRACK: d.id }, stdio: 'inherit' });
    if (r.status !== 0) bad++;
  }
  console.log(bad ? `\n${bad} circuit(s) en échec` : '\nTous les tests passent');
  process.exit(bad ? 1 : 0);
}

let fails = 0;
const check = (n, ok, i = '') => { console.log(`${ok ? '  ✔' : '  ✘'} ${n}${i ? ' — ' + i : ''}`); if (!ok) fails++; };

console.log('▶ génération du monde');
const t0 = performance.now();
const world = await World.create((p) => { if ((p * 100) % 25 < 2.5) process.stdout.write(`\r   ${Math.round(p * 100)} %`); }, trackDef(process.env.TRACK));
console.log(`\r   monde généré en ${((performance.now() - t0) / 1000).toFixed(1)} s`);
const tr = world.track;
let ymin = 1e9, ymax = -1e9, gmax = 0;
for (let i = 0; i < tr.n; i++) { ymin = Math.min(ymin, tr.y[i]); ymax = Math.max(ymax, tr.y[i]); gmax = Math.max(gmax, Math.abs(tr.slope[i])); }
console.log(`   route : altitude ${ymin.toFixed(1)} → ${ymax.toFixed(1)} m, pente max ${(gmax * 100).toFixed(1)} %, longueur ${tr.length.toFixed(0)} m`);
check('route au-dessus de la mer', ymin > 3);
check('pente max raisonnable (< 10 %)', gmax < 0.10);
check('dénivelé intéressant (> 8 m)', ymax - ymin > 8, `${(ymax - ymin).toFixed(1)} m`);

// cohérence sol : sur la ligne centrale, ground() = altitude route
const g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
let maxErr = 0;
for (let i = 0; i < tr.n; i += 7) { world.ground(tr.x[i], tr.z[i], g); maxErr = Math.max(maxErr, Math.abs(g.h - tr.y[i])); if (g.surf !== 0) { check('centre = asphalte', false, `i=${i} surf=${g.surf}`); break; } }
check('ground() colle à la route', maxErr < 0.03, `erreur max ${(maxErr * 100).toFixed(1)} cm`);
// continuité de part et d'autre de la route (pas de falaise)
let maxJump = 0;
for (let i = 0; i < tr.n; i += 11) {
  const nl = tr.nrm(i);
  let prev = null;
  for (let u = 0; u <= 45; u += 0.5) {
    world.ground(tr.x[i] + nl[0] * u, tr.z[i] + nl[1] * u, g);
    if (prev !== null) maxJump = Math.max(maxJump, Math.abs(g.h - prev));
    prev = g.h;
  }
}
check('profil en travers sans falaise (marche < 0,7 m / 0,5 m)', maxJump < 0.7, `saut max ${maxJump.toFixed(2)} m`);

for (const spec of Object.values(CARS)) {
  const skill = 0.92;
  console.log(`\n▶ IA : un tour de circuit (${spec.short})`);
  const sim = new Sim(world, 240);
  const v = new Vehicle(spec, world);
  sim.add(v);
  const slot = world.gridSlot(0);
  v.reset(slot.x, slot.z, slot.heading, 0);
  const P = spec.engine.basePower ?? spec.engine.torque.reduce((m, [r, t]) => Math.max(m, t * r * Math.PI / 30), 0);
  const line = new RacingLine(tr, spec, { skill, power: P * 0.82 });
  const ai = new AIDriver(world, v, line, { skill });
  let lastS = slot.s, lapT = null, elapsed = 0, maxLat = 0, wallHits = 0, s0 = slot.s, dist = 0, vmax = 0, off = 0;
  let crossed = false, pS = slot.s; const ghost = [];
  sim.onStep = (dt) => ai.update(dt, null);
  const T = Math.max(220, tr.length / 25);   // durée max simulée : large pour un tour de 13 km
  for (let k = 0; k < T * 240; k++) {
    sim.step(); elapsed += sim.dt;
    if (k % 12 === 0) ghost.push(v.px, v.py, v.pz, v.qx, v.qy, v.qz, v.qw);   // enregistrement à 20 Hz comme le fantôme du jeu
    const s = ai.s;
    if (!crossed && lastS > tr.length * 0.9 && s < tr.length * 0.1) { crossed = true; lapT = elapsed; }
    if (crossed && s > tr.length * 0.97 && lapT !== null && !ai._done) { ai._done = elapsed; }
    lastS = s;
    maxLat = Math.max(maxLat, Math.abs(v.latG)); vmax = Math.max(vmax, v.speed * 3.6);
    if (ai.q.d > tr.halfW[ai.idx] + 1.3) off += sim.dt;
    if (v.lastImpact > 2.5) { wallHits++; v.lastImpact = 0; }
    if (ai.needsRespawn) { console.log(`   ⚠ respawn demandé à t=${elapsed.toFixed(1)} s, s=${s.toFixed(0)} (d=${ai.q.d.toFixed(1)}, v=${(v.speed * 3.6).toFixed(0)} km/h)`); break; }
    if (ai._done && pS > tr.length * 0.9 && s < tr.length * 0.1) { ai._wrap = elapsed; break; }
    pS = s;
  }
  console.log(`   skill ${skill} : tour complet en ${ai._done ? (ai._done - lapT).toFixed(1) : '—'} s ` + (lapT ? `(départ lancé à ${lapT.toFixed(1)} s)` : ''));
  console.log(`   v max ${vmax.toFixed(0)} km/h, G latéral max ${maxLat.toFixed(2)}, hors piste ${off.toFixed(1)} s, impacts ${wallHits}`);
  check('boucle terminée sans respawn', !!ai._done);
  if (ai._done) {
    const sp = buildSplits(tr, ghost), real = (ai._wrap ?? ai._done) - lapT;
    check('écart : temps intermédiaires construits', !!sp);
    if (sp) {
      let mono = true; for (let i = 1; i < sp.length; i++) if (sp[i] < sp[i - 1]) mono = false;
      check('écart : temps intermédiaires croissants', mono && sp[0] < 0.3);
      check(`écart : dernier temps ≈ temps du tour (${sp[sp.length - 1].toFixed(1)} s vs ${real.toFixed(1)} s)`, Math.abs(sp[sp.length - 1] - real) < 0.6);
      const a = splitAt(sp, tr.length * 0.5);
      check(`écart : mi-parcours cohérent (${a.toFixed(1)} s)`, a > real * 0.3 && a < real * 0.7);
    }
  }
  check('reste sur la piste (< 3 s dehors)', off < 3);
  check('pas d’impact', wallHits === 0);
}
console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
process.exit(fails ? 1 : 0);
