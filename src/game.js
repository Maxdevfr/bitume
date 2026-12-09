// Orchestration du jeu : sessions (balade libre / contre-la-montre / course), pilotes, chrono, caméra, boucle de rendu.
import * as THREE from 'three';
import { Sim } from './sim/sim.js';
import { Vehicle } from './sim/vehicle.js';
import { CARS } from './sim/cars.js';
import { DEFAULT_TRACK } from './sim/tracks.js';
import { RacingLine, AIDriver } from './sim/ai.js';
import { buildSplits, splitAt } from './sim/splits.js';
import { CarVisual } from './render/carVisual.js';
import { CameraRig, CAM_MODES, camIndex } from './render/camera.js';
import { clamp, lerp, wrapAngle, fmtTime } from './util.js';
import { loadRecords, saveRecords, saveSettings } from './config.js';
import { makeRemote } from './net/remote.js';

const AI_NAMES = ['L. Moreau', 'A. Kovač', 'S. Tanaka', 'M. Okafor', 'J. Rinaldi', 'E. Duval', 'T. Berg', 'N. Alves'];
const AI_COLORS = ['#e8e8ea', '#1f4ea6', '#f1c40f', '#101114', '#2d7a4b', '#e8590c', '#7d8a96', '#8e44ad'];

export class Game {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.sim = new Sim(this.world, 240);
    this.state = 'menu';               // menu | countdown | racing | paused | finished
    this.mode = 'free';
    this.racers = []; this.player = null;
    this.cameraRig = new CameraRig(this.camera);
    this.cameraRig.mode = camIndex(this.S.camera);
    this.time = 0; this.alpha = 1; this.menuT = 0;
    this._g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
    this.groundFn = (x, z) => { this.world.ground(x, z, this._g); return this._g.h; };
    this.records = loadRecords();
    this.trackId = this.world.def.id;
    this.raceT0 = 0; this.countdown = 0; this.lapsTotal = 3;
    this.manualLights = false; this.photo = false; this.q = { i: 0, t: 0, u: 0, d: 0, tx: 0, tz: 1, s: 0 };
    this.sim.onStep = (dt) => this._onStep(dt);
    this.lineCache = new Map();
    this.ghost = null; this.ghostVisual = null; this.rec = null; this.bestGhost = null;
    this.pendingMsgs = [];
    this.world.track.length;
  }

  get track() { return this.world.track; }

  // ---------------------------------------------------------------------------------------------------------------
  // Coureurs
  // ---------------------------------------------------------------------------------------------------------------
  _lineFor(spec, skill) {
    const key = spec.id + ':' + skill.toFixed(3);
    let l = this.lineCache.get(key);
    if (!l) {
      const P = spec.engine.basePower ?? spec.engine.torque.reduce((m, [r, t]) => Math.max(m, t * r * Math.PI / 30), 0);
      l = new RacingLine(this.track, spec, { skill, power: P * 0.82 });
      this.lineCache.set(key, l);
    }
    return l;
  }

  _makeRacer({ spec, paint, isPlayer, name, skill = 0.9, slot, remote = false }) {
    const veh = new Vehicle(spec, this.world);
    veh.assist.steerSpeed = this.S.steerSpeed; veh.assist.abs = this.S.abs; veh.assist.tcs = this.S.tcs;
    veh.assist.automatic = this.S.automatic; veh.assist.autoReverse = this.S.autoReverse; veh.assist.counterSteer = this.S.counterSteer; veh.assist.steerAssist = isPlayer ? this.S.steerAssist : 0;
    const g = this.world.gridSlot(slot);
    veh.reset(g.x, g.z, g.heading, 0);
    this.sim.add(veh);
    const visual = new CarVisual(this.assets, spec, { paint, lods: isPlayer ? [0] : [0, 1, 2] });
    this.scene.add(visual.root); this.scene.add(visual.shadow);
    if (isPlayer) visual._makeCluster();   // créé tout de suite (caché) : sa 1re apparition en vue intérieure compilait un shader (~45 ms)
    const r = {
      veh, visual, isPlayer, name, spec, color: paint, ai: null, skill,
      s: g.s, u: 0, total: -(this.track.length - g.s) % this.track.length, lapsDone: 0, prevS: g.s, lapStart: 0, curLap: 0, lastLap: null, bestLap: null,
      finished: false, finishTime: null, pos: 1, delta: null, lineT: null, invalid: false, penalty: 0, offT: 0, offGap: 99, lapTimes: [], px: veh.px, pz: veh.pz, wrong: false,
    };
    r.total = -((this.track.length - g.s + this.track.length) % this.track.length);
    if (remote) makeRemote(r);
    else if (!isPlayer) {
      const line = this._lineFor(spec, skill);
      r.ai = new AIDriver(this.world, veh, line, { skill, aggression: 0.35 + Math.random() * 0.5 });
      r.ai.enabled = false;
    }
    this.racers.push(r);
    return r;
  }

  clearRacers() {
    for (const r of this.racers) { this.sim.remove(r.veh); r.visual.dispose(); }
    this.racers = []; this.player = null;
    if (this.ghostVisual) { this.ghostVisual.dispose(); this.ghostVisual = null; }
  }

  /** Prépare une session : place les voitures, état « menu » (voiture à l'arrêt, caméra d'orbite). */
  /** Clé des records : l'ancien format (id de voiture seul) reste celui du circuit par défaut. */
  recKey(carId) { return this.trackId === DEFAULT_TRACK ? carId : `${this.trackId}/${carId}`; }

  _newSession(mode) {
    this.clearRacers();
    if (this.nightLights) this.nightLights.detach();
    this.mode = mode; this.pendingFinish = undefined; this.photo = false; this.cameraRig.photo = false; this.manualLights = false;
    this.netRace = false; this.netOverlay = false;
  }

  prepare(mode) {
    this._newSession(mode);
    const S = this.S, spec = CARS[S.car] || CARS.f458;
    const aiN = mode === 'race' ? S.aiCount : 0;
    const playerSlot = mode === 'race' ? Math.min(3, aiN) : 0;
    const paint = spec.paints[S.paint % spec.paints.length];
    // le joueur d'abord (pour partager la grille)
    const slots = []; for (let i = 0; i <= aiN; i++) slots.push(i);
    this.player = this._makeRacer({ spec, paint, isPlayer: true, name: 'Vous', slot: playerSlot });
    let k = 0;
    for (let i = 0; i <= aiN && k < aiN; i++) {
      if (i === playerSlot) continue;
      const skill = lerp(0.72, 1.0, S.difficulty) * (0.94 + 0.06 * Math.random());
      this._makeRacer({ spec, paint: AI_COLORS[(k + 1) % AI_COLORS.length], isPlayer: false, name: AI_NAMES[k % AI_NAMES.length], skill, slot: i });
      k++;
    }
    this.lapsTotal = this.world.def.laps ? (S.lapsLong ?? this.world.def.laps) : S.laps;   // un tour par défaut sur les très longs circuits
    // enregistrement / fantôme
    const rec = this.records[this.recKey(spec.id)];
    this.bestGhost = null; this.bestRef = null;
    if (mode === 'time' && rec && rec.ghost) { this.bestGhost = rec.ghost; this.bestRef = rec.best; }
    this.bestSplits = this.bestGhost ? buildSplits(this.track, this.bestGhost) : null;
    if (this.bestSplits && this.bestSplits.startIndex > 0) { this.bestGhost = this.bestGhost.slice(this.bestSplits.startIndex * 7); this.bestSplits = buildSplits(this.track, this.bestGhost); }   // anciens records : départ de la grille retiré
    if (mode === 'time') {
      this.ghostVisual = new CarVisual(this.assets, spec, { paint: '#38d9ff', lods: [1] });
      this.ghostVisual.root.visible = false; this.ghostVisual.shadow.visible = false;
      this.scene.add(this.ghostVisual.root);
      const m = this.ghostVisual.root; m.traverse(o => { if (o.isMesh && o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.38; o.material.depthWrite = false; o.castShadow = false; } });
    }
    this._ready(mode);
  }

  /** Course en réseau : même grille chez tout le monde ; les voitures des autres (et les IA chez les invités) sont reçues. */
  prepareNet(grid, cfg, host) {
    this._newSession('race');
    this.netRace = true;
    const used = new Set();   // deux joueurs avec la même voiture de la même couleur : le second change de peinture
    for (let slot = 0; slot < grid.length; slot++) {
      const e = grid[slot], spec = CARS[e.car] || CARS.f458, ai = e.ai !== null;
      let p = e.paint % spec.paints.length;
      if (!ai) { while (used.has(spec.model + spec.paints[p]) && used.size < spec.paints.length) p = (p + 1) % spec.paints.length; used.add(spec.model + spec.paints[p]); }
      const r = this._makeRacer({
        spec, slot, isPlayer: e.me, remote: !e.me && !(ai && host),
        paint: ai ? AI_COLORS[(e.ai + 1) % AI_COLORS.length] : spec.paints[p],
        name: e.me ? 'Vous' : ai ? AI_NAMES[e.ai % AI_NAMES.length] : e.name,
        skill: lerp(0.72, 1.0, cfg.difficulty) * (0.94 + 0.06 * Math.random()),
      });
      r.cid = e.cid; r.human = !ai;
      if (e.me) this.player = r;
    }
    this.lapsTotal = cfg.laps;
    this.bestGhost = null; this.bestRef = null; this.bestSplits = null;
    this._ready('race');
  }

  removeRacer(cid) {
    const i = this.racers.findIndex((r) => r.cid === cid && !r.isPlayer);
    if (i < 0) return;
    const r = this.racers[i];
    this.sim.remove(r.veh); r.visual.dispose(); this.racers.splice(i, 1);
    this.hud.message(`${r.name} a quitté la course`, 2200, 'tiny');
  }

  _ready(mode) {
    if (this.nightLights) this.nightLights.attach(this.player.visual);
    this.player.visual.showCluster(true); this.player.visual.showCluster(false);   // crée le combiné maintenant (sinon sa compilation se fait à la 1re vue intérieure)
    if (window.__warmShaders) window.__warmShaders();   // phares allumés, combiné, nouveaux matériaux : tout est compilé avant le départ (sinon image de 150-370 ms à l'appui sur L)
    // 2e passe dans l'état « vue intérieure » (matériaux simplifiés, combiné visible) : sinon image de 130-190 ms au 1er appui sur V
    if (window.__warmShaders) { const pv = this.player.visual; pv.setInterior(true); pv.showCluster(true); window.__warmShaders(); pv.showCluster(false); pv.setInterior(false); }
    this.hud.setMode(mode);
    this.state = 'menu'; this.menuT = 0;
    this.cameraRig.initialized = false;
  }

  start() {
    this.hud.show(true);
    this._resetClocks();
    if (this.mode === 'free') { this.state = 'racing'; this.raceT0 = this.sim.time; this._setAI(false); this.hud.hint('Balade libre — R : remettre sur la piste · N : heure · J : météo'); setTimeout(() => this.hud.hint(''), 7000); return; }
    // départ arrêté : compte à rebours
    this.state = 'countdown'; this.countdown = 4.8; this.player.veh.input.handbrake = 1;
    for (const r of this.racers) { r.veh.input.handbrake = 1; r.veh.input.brake = 0; }
    this.hud.lights(0);
  }

  _setAI(on) { for (const r of this.racers) if (r.ai) r.ai.enabled = on; }
  _resetClocks() {
    this.feel = { pos: this.player.pos, seen: this.player.pos, hold: 0, t: 0, gapT: 0, vmax: 0, passes: 0, draftT: 0, last: false };
    for (const r of this.racers) { r.veh.draft = 0; }
    for (const r of this.racers) { r.lapStart = this.sim.time; r.lapsDone = 0; r.finished = false; r.lastLap = null; r.bestLap = null; r.lapTimes = []; r.lineT = null; r.invalid = false; r.penalty = 0; r.offT = 0; r.offGap = 99; }
    const g = this.world.gridSlot(0); // rien : conservé pour clarté
    this.rec = []; this.recT = 0; this.recCross = 0;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Boucle physique (appelée à chaque pas fixe)
  // ---------------------------------------------------------------------------------------------------------------
  _onStep(dt) {
    const tr = this.track, L = tr.length, R = this.racers;
    const q = this.q;
    for (let k = 0; k < R.length; k++) {
      const r = R[k], v = r.veh;
      if (tr.nearest(v.px, v.pz, q, 150)) {
        const s = q.s; r.u = q.u; r.s = s; r.d = q.d;
        let d = s - r.prevS; if (d > L / 2) d -= L; else if (d < -L / 2) d += L;
        if (Math.abs(d) < 40) r.total += d;
        r.prevS = s;
        r.tx = q.tx; r.tz = q.tz;
      }
      if (r.net) r.total = r.net.total;
      r.px = v.px; r.pz = v.pz;
    }
    if (this.state === 'racing' || this.state === 'countdown') {
      const others = R.map(r => ({ veh: r.veh, s: r.s, u: r.u }));
      for (const r of R) if (r.ai) {
        r.ai.update(dt, others);
        if (r.ai.needsRespawn) { this.respawn(r, true); r.ai.needsRespawn = false; r.ai.stuck = 0; r.ai.offTrack = 0; }
      }
      if (this.state === 'racing') { this._raceStep(dt); if (this.mode === 'race') this._raceFeel(dt); }
    }
    // enregistrement du fantôme (20 Hz)
    if (this.state === 'racing' && this.mode === 'time' && this.player) {
      this.recT += dt;
      if (this.recT >= 0.05) { this.recT -= 0.05; const v = this.player.veh; this.rec.push(v.px, v.py, v.pz, v.qx, v.qy, v.qz, v.qw); }
    }
  }

  _raceStep(dt) {
    const L = this.track.length, now = this.sim.time;
    for (const r of this.racers) {
      if (r.remote) {   // tours et temps : annoncés par son propriétaire
        const n = r.net;
        if (n) { r.lapsDone = n.laps; r.bestLap = n.best < 0 ? null : n.best; r.finished = n.finishTime >= 0; r.finishTime = r.finished ? n.finishTime : null; }
        continue;
      }
      if (r.finished) continue;
      const done = Math.max(0, Math.floor(r.total / L));
      const t0 = this.mode === 'time' ? r.lineT : r.lapStart;      // contre-la-montre : chrono depuis la ligne (tour lancé), course : depuis le départ
      r.curLap = t0 === null ? 0 : now - t0;
      if (r.lineT === null && r.total >= 0) { r.lineT = now; if (r.isPlayer && this.rec) this.recCross = this.rec.length; }   // 1er passage de la ligne (le tour 1 part de la grille, derrière)
      if (r.isPlayer) this._trackLimits(r, dt, now);
      if (done > r.lapsDone) {
        const lapT = now - (t0 ?? r.lapStart), valid = !r.invalid;
        r.lapsDone = done; r.lastLap = lapT; r.lapTimes.push(lapT);
        const newBest = valid && (r.bestLap === null || lapT < r.bestLap);
        if (newBest) r.bestLap = lapT;
        r.lapStart = now; r.lineT = now;
        if (r.isPlayer) { this._playerLap(r, lapT, newBest, valid); r.invalid = false; }
        if (this.mode !== 'time' && done >= this.lapsTotal) {
          r.finished = true; r.finishTime = now - this.raceT0 + r.penalty;
          if (r.isPlayer) { this.hud.message(r.pos === 1 ? 'VICTOIRE !' : 'ARRIVÉE', 2500); this.pendingFinish = 3.5; }
          else if (r.ai) { r.ai.skill = r.ai.skill; }
        }
      }
    }
    // classement
    const order = [...this.racers].sort((a, b) => (b.finished !== a.finished ? (b.finished ? 1 : -1) : (a.finished && b.finished ? a.finishTime - b.finishTime : b.total - a.total)));
    order.forEach((r, i) => r.pos = i + 1);
    // écart avec le meilleur tour (contre-la-montre)
    const p = this.player;
    if (this.mode === 'time' && this.bestGhost) {
      p.delta = null;
    }
    if (this.mode === 'time' && this.bestSplits && p.lineT !== null && !p.invalid) p.delta = (now - p.lineT) - splitAt(this.bestSplits, ((p.s % L) + L) % L);
    else if (p) p.delta = null;
  }

  /** Ambiance de course : aspiration, écarts en direct, dépassements, dernier tour. */
  _raceFeel(dt) {
    const f = this.feel, p = this.player;
    if (!f) return;
    // aspiration : une voiture 4 à 30 m devant, dans le même axe
    for (const r of this.racers) {
      const v = r.veh; let best = 0;
      if (v.speed > 25) for (const o of this.racers) {
        if (o === r) continue;
        const dx = o.veh.px - v.px, dz = o.veh.pz - v.pz, ahead = dx * v.r02 + dz * v.r22;
        if (ahead < 4 || ahead > 30) continue;
        const side = Math.abs(dx * v.r22 - dz * v.r02);
        if (side < 2.2) best = Math.max(best, (1 - (ahead - 4) / 26) * (1 - side / 2.2));
      }
      v.draft = (v.draft || 0) + (Math.min(1, best * 1.5) - (v.draft || 0)) * Math.min(1, dt * 3);
    }
    f.t += dt;
    f.vmax = Math.max(f.vmax, p.veh.speed);
    this.hud.draft(p.veh.draft);
    if (p.finished) { this.hud.gaps(null, null); return; }
    // changement de place, confirmé après 0,6 s (pas pendant la cohue du départ)
    if (p.pos !== f.seen) { f.seen = p.pos; f.hold = 0; }
    else if (p.pos !== f.pos && (f.hold += dt) > 0.6) {
      const up = p.pos < f.pos;
      if (up) f.passes += f.pos - p.pos;
      if (f.t > 5) this.hud.banner(`${up ? '▲' : '▼'} ${p.pos}${p.pos === 1 ? 'er' : 'e'}`, up ? 'DÉPASSEMENT' : 'PLACE PERDUE', up ? 'up' : 'down');
      f.pos = p.pos;
    }
    if (!f.last && this.lapsTotal > 1 && p.lapsDone === this.lapsTotal - 1) { f.last = true; this.hud.banner('DERNIER TOUR', 'tout donner', 'last'); }
    // écarts avec la voiture devant et derrière, en secondes
    if ((f.gapT -= dt) > 0) return;
    f.gapT = 0.2;
    const near = (pos) => { const o = this.racers.find((r) => r.pos === pos); return o ? { name: o.name, gap: Math.abs(o.total - p.total) / Math.max(20, p.veh.speed) } : null; };
    this.hud.gaps(near(p.pos - 1), near(p.pos + 1));
  }

  /** Limites de piste (joueur) : les 4 roues hors de la route (herbe, terre, sable, gravier, eau ; l'asphalte de dégagement et les vibreurs sont tolérés).
   *  Contre-la-montre : le tour est invalidé. Course : 2 s de pénalité par sortie (au plus une toutes les 5 s). */
  _trackLimits(r, dt, now) {
    const w = r.veh.wheels; let out = 0;
    for (let k = 0; k < 4; k++) if (w[k].surf >= 2) out++;
    r.offGap += dt;
    if (out < 4 || r.veh.speed < 3) { r.offT = 0; return; }
    r.offT += dt;
    if (r.offT < 0.25) return;                                   // quelques centimètres hors de la ligne ne comptent pas
    if (this.mode === 'time') { if (!r.invalid) { r.invalid = true; this.hud.message('SORTIE DE PISTE — TOUR INVALIDÉ', 2200, 'tiny'); } }
    else if (r.offGap > 5) { r.offGap = 0; r.penalty += 2; this.hud.message('SORTIE DE PISTE  +2 s', 2200, 'tiny'); }
  }

  _playerLap(r, lapT, newBest, valid = true) {
    if (!valid) { this.hud.message('TOUR INVALIDÉ  ' + fmtTime(lapT), 2200, 'tiny'); this.rec = []; this.recT = 0; this.recCross = 0; return; }
    if (this.mode === 'time') {
      const rec = this.records[this.recKey(r.spec.id)] || (this.records[this.recKey(r.spec.id)] = {});
      if (rec.best === undefined || lapT < rec.best) {
        rec.best = lapT; rec.at = Date.now(); rec.ghost = this.rec ? Array.from(this.rec.slice(this.recCross), (x, i) => +x.toFixed(i % 7 < 3 ? 2 : 4)) : null;
        saveRecords(this.records);
        this.bestGhost = rec.ghost; this.bestSplits = buildSplits(this.track, rec.ghost);
        this.hud.message('MEILLEUR TOUR ' + fmtTime(lapT), 2600, true);
      } else this.hud.message(fmtTime(lapT), 1800, true);
      if (rec.best !== undefined) r.bestLap = Math.min(r.bestLap ?? 1e9, rec.best);
      r.delta = lapT - (this.bestRef ?? lapT); this.bestRef = rec.best;
      this.rec = []; this.recT = 0; this.recCross = 0;
    } else {
      const left = this.lapsTotal - r.lapsDone;
      if (left > 0) this.hud.message(newBest ? 'MEILLEUR TOUR ' + fmtTime(lapT) : fmtTime(lapT), 1800, true);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  respawn(r, keepSpeed = false) {
    const tr = this.track, v = r.veh;
    const p = tr.at(r.s);
    const i = Math.floor(r.s / tr.ds) % tr.n;
    const off = r.ai ? r.ai.line.off[i] * 0.5 : 0;
    const nl = tr.nrm(i);
    v.reset(p[0] + nl[0] * off, p[1] + nl[1] * off, p[3], keepSpeed ? 18 : 0);
    v.input.throttle = 0; v.input.brake = 0; v.input.handbrake = 0;
    r.prevS = r.s;
    if (r.ai) { r.ai.launch = false; r.ai.latOff = 0; }
    if (r.isPlayer) {
      this.cameraRig.initialized = false;
      if (this.mode === 'time' && this.state === 'racing' && !r.invalid) { r.invalid = true; this.hud.message('VOITURE REPLACÉE — TOUR INVALIDÉ', 2200, 'tiny'); } else this.hud.message('Voiture replacée', 900, true);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Boucle de rendu
  // ---------------------------------------------------------------------------------------------------------------
  frame(dt) {
    const S = this.S, inp = this.input;
    const pl = this.player;
    this.time += dt;
    if (!pl) return;
    const veh = pl.veh;
    inp.update(dt, veh.speed);

    if (this.menu && (this.state === 'menu' || this.state === 'paused' || this.state === 'finished' || this.netOverlay)) this.menu.padNavigate(inp);

    // ---- touches globales
    if (this.state === 'paused' && (inp.was('KeyP') || inp.was('Escape')) && this.onPause) { this.onPause(); inp.pressed.delete('KeyP'); inp.pressed.delete('Escape'); }   // touche consommée (sinon elle remet aussitôt en pause)
    if (this.state === 'racing' || this.state === 'countdown') {
      if (inp.was('KeyP') || inp.was('Escape')) this.onPause && this.onPause();
      if (inp.was('KeyC')) { this.cameraRig.next(); this.S.camera = CAM_MODES[this.cameraRig.mode]; saveSettings(this.S); }
      if (inp.was('KeyV')) { this.cameraRig.toggleInterior(); this.S.camera = CAM_MODES[this.cameraRig.mode]; saveSettings(this.S); }
      if (inp.was('KeyR') && !this.netOverlay) this.respawn(pl);
      if (inp.was('KeyL')) { this.manualLights = !this.manualLights; this.hud.message(this.manualLights ? 'Phares allumés' : 'Phares auto', 900, true); }
      if (inp.was('KeyT')) this.hud.toggleTelem();
      if (inp.was('KeyM') && this.audio) this.audio.toggleMute();
      if (inp.was('KeyH') && this.audio) this.audio.horn(true);
      if (this.mode === 'free') {
        if (inp.was('KeyN')) { const hs = [7, 10, 13, 16, 18.5, 19.7, 20.7, 22.5, 3.5]; const i = hs.findIndex(h => Math.abs(h - this.atmosphere.time) < 0.3); this.atmosphere.setTime(hs[(i + 1) % hs.length]); this.S.time = this.atmosphere.time; }
        if (inp.was('KeyJ')) { const ws = ['clair', 'nuageux', 'pluie', 'brouillard']; const i = ws.indexOf(this.curWeather || 'clair'); this.curWeather = ws[(i + 1) % ws.length]; this.atmosphere.setWeather(this.curWeather); this.hud.message('Météo : ' + this.curWeather, 1200, true); }
      }
      if (inp.was('KeyG')) { this.S.mirror = this.S.mirror === false; this.hud.message(this.S.mirror ? 'Rétroviseurs' : 'Rétroviseurs masqués', 900, true); }
      if (inp.was('KeyF')) { this.photo = !this.photo; this.cameraRig.photo = this.photo; this.hud.show(!this.photo); }
      if (this.photo) { if (inp.down('ArrowLeft')) this.cameraRig.photoYaw -= dt * 1.2; if (inp.down('ArrowRight')) this.cameraRig.photoYaw += dt * 1.2; if (inp.down('ArrowUp')) this.cameraRig.photoPitch = Math.min(1.2, this.cameraRig.photoPitch + dt); if (inp.down('ArrowDown')) this.cameraRig.photoPitch = Math.max(-0.1, this.cameraRig.photoPitch - dt); if (inp.down('KeyW')) this.cameraRig.photoDist = Math.max(3, this.cameraRig.photoDist - dt * 5); if (inp.down('KeyS')) this.cameraRig.photoDist = Math.min(30, this.cameraRig.photoDist + dt * 5); }
    }

    // ---- commandes du joueur
    const a = veh.assist;
    // en réseau rien ne se fige : menu ouvert ou course finie, l'IA tient le volant
    const auto = this.autopilot || (this.netRace && (this.netOverlay || pl.finished));
    if (auto) { a.automatic = true; a.steerAssist = 0; a.abs = true; a.tcs = true; }
    else { a.abs = S.abs; a.tcs = S.tcs; a.automatic = S.automatic; a.autoReverse = S.autoReverse; a.steerSpeed = S.steerSpeed; a.counterSteer = S.counterSteer; a.steerAssist = S.steerAssist; }
    const racing = this.state === 'racing' || this.state === 'countdown';
    if (auto && racing) {
      if (!pl.ai) { const line = this._lineFor(pl.spec, 0.9); pl.ai = new AIDriver(this.world, pl.veh, line, { skill: 0.9 }); pl.ai.launch = true; }
      pl.ai.enabled = this.state === 'racing';
    } else if (pl.ai && !auto) { pl.ai = null; }
    if (racing && !this.photo && !auto) {
      veh.input.throttle = inp.throttle; veh.input.brake = inp.brake; veh.input.steer = inp.steer;
      veh.input.handbrake = this.state === 'countdown' ? 1 : inp.handbrake;
      if (inp.shiftUp) veh.input.shift = 1; if (inp.shiftDown) veh.input.shift = -1;
      if (inp.was('Tab')) { S.automatic = !S.automatic; saveSettings(S); }
    } else if (this.state === 'menu') { veh.input.handbrake = 1; veh.input.throttle = 0; }
    if (this.state === 'paused' || this.state === 'finished') {}

    // ---- simulation
    let alpha = 1;
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const c = this.countdown;
      const lit = c > 4.2 ? 0 : Math.min(5, Math.floor((4.2 - c) / 0.65) + 1);
      if (c <= 0.0) { this.state = 'racing'; this.raceT0 = this.sim.time; this._setAI(true); for (const r of this.racers) { r.veh.input.handbrake = 0; r.lapStart = this.sim.time; r.lineT = null; r.invalid = false; } this.hud.lights(5, true); if (this.props) this.props.setStartLights(5, true); this.hud.message('GO !', 900); setTimeout(() => { this.hud.lights(-1); if (this.props) this.props.setStartLights(0); }, 1200); if (this.audio) this.audio.beep(true); }
      else { this.hud.lights(lit); if (this.props) this.props.setStartLights(lit); if (lit !== this._lastLit && this.audio) this.audio.beep(false); this._lastLit = lit; }
      alpha = this.sim.advance(dt);
    } else if (this.state === 'racing') alpha = this.sim.advance(dt);
    this.alpha = alpha;
    if (this.netRace && this.session) this.session.tick(dt);

    if (this.pendingFinish !== undefined && this.state === 'racing') { this.pendingFinish -= dt; if (this.pendingFinish <= 0) { this.pendingFinish = undefined; this.onFinish && this.onFinish(); } }

    // ---- visuels
    const camPos = this.camera.position;
    if (this.nightLights) this.nightLights.beamI = CAM_MODES[this.cameraRig.mode] === 'intérieur' ? 650 : 1100;   // vue intérieure : la chaussée toute proche saturerait en aplat blanc
    const lightsOn = this.nightLights ? this.nightLights.update(dt, this.atmosphere.night, this.manualLights) : false;
    for (const r of this.racers) {
      r.visual.lightsOn = r.isPlayer ? lightsOn : this.atmosphere.night > 0.3;
      if (!r.isPlayer) { const d = Math.hypot(r.veh.px - camPos.x, r.veh.pz - camPos.z); r.visual.setLod(d < 20 ? 0 : d < 60 ? 1 : 2); r.visual.root.visible = d < 900; r.visual.shadow.visible = r.visual.root.visible && d < 120; }
      r.visual.update(r.veh, alpha, r.isPlayer ? { units: this.S.units, night: this.atmosphere.night, time: this.atmosphere.time } : undefined);
      if (!r.isPlayer && r.visual.root.visible && r.visual.shadow.visible === false) r.visual.shadow.visible = false;
    }
    // fantôme
    if (this.ghostVisual) this._updateGhost();

    // ---- caméra
    if (this.state === 'menu') { if (this.intro) this.intro.camera(dt); else this._menuCamera(dt); }
    else {
      const shake = clamp(veh.lastImpact * 0.012, 0, 0.12);
      this.cameraRig.baseFov = S.fov;
      this.cameraRig.lookX = inp.lookX; this.cameraRig.lookY = inp.lookY;
      this.cameraRig.update(dt, veh, pl.visual, this.groundFn, inp.lookBack, shake);
      pl.visual.setInterior(['capot', 'intérieur', 'pare-chocs'].includes(CAM_MODES[this.cameraRig.mode]) && !this.photo);
      pl.visual.showCluster(CAM_MODES[this.cameraRig.mode] === 'intérieur' && !this.photo);
      veh.lastImpact *= Math.exp(-dt * 4);
    }
    this.camera.updateMatrixWorld();
    if (this.netRace) this._nameTags(); else if (this._tagged) { this._tagged = false; this.hud.tags([]); }

    // ---- environnement
    this.atmosphere.update(dt, this.camera.position, pl.visual.root.position);
    this.terrainR.update(this.camera.position);
    this.trees.update(dt, this.camera.position);
    if (this.water) this.water.userData.update(this.time);
    if (this.props) this.props.update(dt, this.atmosphere.night, this.time);
    this.uniforms.uWet.value = this.atmosphere.weather.wet; this.uniforms.uTime.value = this.time;
    this.veh_gripScale = 1 - 0.28 * this.atmosphere.weather.wet;
    for (const r of this.racers) r.veh.gripScale = this.veh_gripScale;

    if (this.fx) this.fx.update(dt, this, alpha);
    if (this.audio && this.state !== 'menu') this.audio.update(dt, this);

    // ---- HUD
    if (this.state !== 'menu') {
      const others = this.racers.filter(r => !r.isPlayer).map(r => ({ px: r.veh.px, pz: r.veh.pz, color: r.color }));
      const wrong = pl.wrong = this._wrongWay(pl);
      this.hud.units = S.units;
      this.hud.update(dt, { v: veh, race: { mode: this.mode, laps: this.lapsTotal, player: pl, racers: this.racers }, others, ghost: this.ghostPos, camName: CAM_MODES[this.cameraRig.mode], cluster: !!(pl.visual.cluster && pl.visual.cluster.mesh.visible), wrongWay: wrong });
    }
    inp.endFrame();
  }

  _nameTags() {
    const list = [], v = this._tagV || (this._tagV = new THREE.Vector3());
    this._tagged = true;
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    if (this.state !== 'menu' && !this.photo && !this.netOverlay) for (const r of this.racers) {
      if (r.isPlayer || !r.human) continue;
      v.copy(r.visual.root.position); v.y += 1.35;
      const d = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (d < 220 && v.z < 1 && Math.abs(v.x) < 0.96 && Math.abs(v.y) < 0.9) list.push({ name: r.name, x: (v.x + 1) / 2, y: (1 - v.y) / 2, d });
    }
    this.hud.tags(list);
  }

  _wrongWay(r) {
    if (r.veh.speed < 4 || r.d === undefined || r.d > 40) return false;
    return (r.veh.r02 * r.tx + r.veh.r22 * r.tz) < -0.4 && r.veh.vFwd > 2;
  }

  _updateGhost() {
    const gv = this.ghostVisual, gd = this.bestGhost;
    if (!gd || this.state !== 'racing' || this.mode !== 'time') { gv.root.visible = false; this.ghostPos = null; return; }
    if (this.player.lineT === null) { gv.root.visible = false; this.ghostPos = null; return; }
    const t = (this.sim.time - this.player.lineT + this.sim.acc) / 0.05;
    const n = gd.length / 7;
    if (t < 0 || t >= n - 1) { gv.root.visible = false; this.ghostPos = null; return; }
    const i = Math.floor(t), f = t - i, a = i * 7, b = a + 7;
    const x = lerp(gd[a], gd[b], f), y = lerp(gd[a + 1], gd[b + 1], f), z = lerp(gd[a + 2], gd[b + 2], f);
    gv.root.visible = true; gv.root.position.set(x, y, z);
    const q0 = new THREE.Quaternion(gd[a + 3], gd[a + 4], gd[a + 5], gd[a + 6]), q1 = new THREE.Quaternion(gd[b + 3], gd[b + 4], gd[b + 5], gd[b + 6]);
    gv.root.quaternion.copy(q0.slerp(q1, f));
    // roues du fantôme : pose neutre
    const l = gv.lods[0];
    for (let k = 0; k < 4; k++) { const w = this.player.veh.wheels[k]; l.wheels[k].pivot.position.set(w.mx, w.my - this.player.spec.susp.restLen, w.mz); }
    gv.shadow.visible = false;
    this.ghostPos = { x, z };
  }

  _menuCamera(dt) {
    this.menuT += dt;
    const p = this.player.visual.root.position, a = this.menuT * 0.16 + 0.7, r = 6.1;
    const cam = this.camera;
    const cx = p.x + Math.sin(a) * r, cz = p.z + Math.cos(a) * r;
    const gy = this.groundFn(cx, cz) + 0.8;
    cam.position.set(cx, Math.max(gy, p.y + 1.35 + Math.sin(this.menuT * 0.23) * 0.25), cz);
    // décalage : la voiture apparaît à droite du menu
    const rx = Math.cos(a), rz = -Math.sin(a);
    cam.lookAt(p.x - rx * 2.0, p.y + 0.55, p.z - rz * 2.0);
    cam.fov = 40; cam.updateProjectionMatrix();
  }

  /** Résultats de course triés. */
  results() {
    const L = this.track.length;
    return [...this.racers].sort((a, b) => a.pos - b.pos).map(r => ({ pos: r.pos, name: r.name, best: r.bestLap, total: r.finished ? r.finishTime : null, laps: Math.min(r.lapsDone, this.lapsTotal), me: r.isPlayer, human: r.human ?? r.isPlayer }));
  }
}
