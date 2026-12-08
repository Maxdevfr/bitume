// Intro de démarrage : « appuyez sur une touche » (le son exige un geste), cinq feux, trois plans sur la voiture avec le moteur,
// titre, puis menu. La caméra est pilotée depuis Game (état « menu »), le texte et les effets sont en HTML/CSS (transform et opacité).
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../util.js';
import { STATS } from './menu.js';

const LIGHTS = [0.35, 0.75, 1.15, 1.55, 1.95], GO = 2.55, CUTS = [2.7, 4.5, 6.3, 8.1], END = 10.8;
// plans : caméra (départ → arrivée) et point visé, dans le repère de la voiture (x gauche, y haut, z avant)
const SHOTS = [
  { fov: 36, from: [2.3, -0.1, 3.9], to: [1.55, 0.0, 2.9], look: [0.3, -0.08, 1.0], look2: [0.4, -0.05, 1.1] },
  { fov: 38, from: [5.4, -0.05, -2.6], to: [5.0, 0.35, 2.4], look: [0, -0.12, -0.3], look2: [0, -0.08, 0.4] },
  { fov: 40, from: [-1.7, -0.05, -4.7], to: [-0.35, 0.6, -5.3], look: [0, 0.0, 0], look2: [0, 0.1, 0.4] },
];
// moteur : [instant, régime (0 = ralenti, 1 = rupteur), charge]
const REVS = [[GO, 0, 0.1], [2.95, 0.55, 1], [3.5, 0.08, 0.1], [4.5, 0.12, 0.2], [5.0, 0.68, 1], [5.55, 0.1, 0.1], [6.3, 0.18, 0.3],
  [7.55, 0.96, 1], [7.7, 0.55, 0.3], [7.9, 0.68, 1], [8.9, 0.97, 1], [9.5, 0.2, 0.05], [END, 0.02, 0.05]];

export class Intro {
  constructor(game, menu, audio) {
    this.game = game; this.menu = menu; this.audio = audio;
    this.t = -1; this.cue = 0; this.done = false; this.engine = null;
    this.root = document.getElementById('intro');
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
  }

  /** Attend un geste sur l'écran de chargement (nécessaire pour le son), puis lance la séquence. */
  gate() {
    const loading = document.getElementById('loading');
    loading.classList.add('ready');
    const go = (e) => {
      if (e && (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key || ''))) return;
      if (e) e.preventDefault();
      removeEventListener('keydown', go, true); removeEventListener('pointerdown', go, true);
      this._gate = null;
      this.start();
      loading.style.opacity = 0; setTimeout(() => loading.classList.add('hidden'), 650);
    };
    this._gate = go;
    addEventListener('keydown', go, true); addEventListener('pointerdown', go, true);
  }

  async start() {
    this.t = 0;
    this.root.classList.remove('hidden');
    this.root.querySelector('.bars-cine').classList.add('in');
    this._skip = (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key || '')) return;
      e.preventDefault(); this.finish(true);
    };
    setTimeout(() => { if (!this.done) { addEventListener('keydown', this._skip, true); addEventListener('pointerdown', this._skip, true); } }, 250);
    // la séquence ne démarre qu'une fois le son prêt (sinon le premier bip est perdu), sans attendre plus de 600 ms
    this.holding = true;
    await Promise.race([this.audio.init(), new Promise((r) => setTimeout(r, 600))]);
    if (this.audio.ok && !this.done) {
      this.engine = this.audio._makeEngine(this.game.player.veh.spec);
      this.engine.g.gain.value = 0;
    }
    this.holding = false;
  }

  _padPressed() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    const down = pads.some((p) => p && [0, 1, 9].some((k) => p.buttons[k]?.pressed));
    const edge = down && !this._padDown; this._padDown = down;
    return edge;
  }

  /** Appelé chaque image à la place de la caméra tournante du menu. */
  camera(dt) {
    if (this._padPressed()) { if (this._gate) this._gate(); else if (this.t > 0.25) this.finish(true); }
    if (this.done) return;
    if (this.t < 0 || this.holding) { this._shot(0, 0); return; }
    const before = this.t;
    this.t += Math.min(dt, 0.1);
    const t = this.t, crossed = (x) => before < x && t >= x;
    // feux
    const lamps = this.root.querySelectorAll('.lamps i');
    LIGHTS.forEach((x, i) => { if (crossed(x)) { lamps[i].classList.add('on'); this.audio.beep(false); } });
    if (crossed(GO)) { lamps.forEach((l) => l.classList.remove('on')); this.audio.beep(true); }
    if (crossed(CUTS[0])) this.root.classList.add('rolling');
    CUTS.forEach((x, i) => { if (crossed(x)) this._cut(i); });
    if (t < CUTS[0]) {
      // écran encore noir : on dessine une fois chaque plan à venir, pour que le décor qu'ils découvrent soit déjà prêt
      const k = this._warm = (this._warm || 0) + 1;
      if (k === 4 || k === 8) this._shot(k / 4, 0); else if (k === 12) this._crane(0); else if (k === 16) this._crane(0.5); else this._shot(0, 0);
    }
    else if (t < CUTS[3]) { const k = t < CUTS[1] ? 0 : t < CUTS[2] ? 1 : 2; this._shot(k, (t - CUTS[k]) / (CUTS[k + 1] - CUTS[k])); }
    else this._crane((t - CUTS[3]) / (END - CUTS[3]));
    this._sound(t);
    if (t >= END) this.finish(false);
  }

  _cut(i) {
    const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
    replay(this.root.querySelector('.slash'), 'go');
    if (this.audio.ok) this.audio._burst(1100, 0.6, 0.35, 0.16, 'bandpass');
    const spec = this.game.player.veh.spec, def = this.game.world.def, st = STATS[spec.id] || {};
    const km = (this.game.track.length / 1000).toFixed(1).replace('.', ',');
    const caps = [
      [spec.name, `${st.power || ''} ch`],
      [`${st.top || ''} km/h`, `0 à 100 km/h en ${String(st.accel || '').replace('.', ',')} s`],
      [def.name, `${km} km`],
    ];
    const cap = this.root.querySelector('.cap');
    if (i < 3) { cap.firstElementChild.textContent = caps[i][0]; cap.lastElementChild.textContent = caps[i][1]; replay(cap, 'go'); }
    else {
      cap.classList.remove('go');
      this.root.querySelector('.title').classList.add('go');
      replay(this.root.querySelector('.flash'), 'go');
      if (this.audio.ok) { this.audio._burst(95, 0.7, 1.1, 0.9, 'lowpass'); this.audio._burst(3200, 0.8, 0.25, 0.2, 'highpass'); }
    }
  }

  _shot(k, u) {
    const s = SHOTS[k], car = this.game.player.visual.root, cam = this.game.camera;
    const e = smoothstep(0, 1, u) * 0.7 + u * 0.3;
    car.updateMatrixWorld();
    car.localToWorld(this._a.set(...s.from).lerp(this._b.set(...s.to), e));
    cam.position.copy(this._a);
    car.localToWorld(this._a.set(...s.look).lerp(this._b.set(...s.look2), e));
    cam.lookAt(this._a);
    if (cam.fov !== s.fov) { cam.fov = s.fov; cam.updateProjectionMatrix(); }
  }

  /** Dernier plan : descente de grue qui finit exactement sur la première image de la caméra du menu. */
  _crane(u) {
    const car = this.game.player.visual.root, cam = this.game.camera, p = car.position;
    const e = smoothstep(0, 1, clamp(u, 0, 1));
    const a = 0.7 + (1 - e) * 1.5, r = lerp(10.5, 6.1, e), h = lerp(4.6, 1.35, e);
    const x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
    cam.position.set(x, Math.max(this.game.groundFn(x, z) + 0.8, p.y + h), z);
    const side = 2.0 * e;
    cam.lookAt(p.x - Math.cos(a) * side, p.y + 0.55, p.z + Math.sin(a) * side);
    if (cam.fov !== 40) { cam.fov = 40; cam.updateProjectionMatrix(); }
  }

  _sound(t) {
    const en = this.engine;
    if (!en) return;
    const E = this.game.player.veh.spec.engine, idle = E.idle ?? 950, red = E.redline;
    let i = 0; while (i < REVS.length - 2 && t > REVS[i + 1][0]) i++;
    const [t0, r0, l0] = REVS[i], [t1, r1, l1] = REVS[i + 1], k = clamp((t - t0) / (t1 - t0), 0, 1);
    const now = this.audio.ctx.currentTime, load = lerp(l0, l1, k);
    en.rpm.setTargetAtTime(lerp(idle, red, lerp(r0, r1, k)), now, 0.03);
    en.load.setTargetAtTime(0.12 + 0.88 * load, now, 0.04);
    if (en.boost) en.boost.setTargetAtTime(E.turbo ? load * 0.8 : 0, now, 0.1);
    en.g.gain.setTargetAtTime(t < GO ? 0 : 0.85 * this.game.S.engineVol, now, 0.06);
  }

  /** Fin (naturelle ou passée) : coupe le moteur, retire l'habillage, affiche le menu. */
  finish(skipped) {
    if (this.done) return;
    this.done = true;
    removeEventListener('keydown', this._skip, true); removeEventListener('pointerdown', this._skip, true);
    try { sessionStorage.setItem('bitume.intro', '1'); } catch (e) { /* stockage indisponible */ }
    const en = this.engine;
    if (en) {
      en.g.gain.setTargetAtTime(0, this.audio.ctx.currentTime, 0.12);
      setTimeout(() => { en.node.disconnect(); en.g.disconnect(); en.lp.disconnect(); }, 800);
    }
    this.root.classList.add('out');
    // court délai : la touche qui passe l'intro ne doit pas valider un bouton du menu
    setTimeout(() => {
      this.game.intro = null; this.game.menuT = 0;
      this.menu.main(true);
      this.root.classList.add('hidden');
    }, skipped ? 280 : 420);
  }
}
