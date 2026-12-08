// Commandes : clavier (avec lissage progressif), manette (Gamepad API : gâchettes analogiques, vibrations) et volant générique.
import { clamp } from './util.js';

// Étiquette réelle d'une touche selon la disposition du clavier (AZERTY, QWERTZ…) : l'API est absente de Firefox → repli lisible.
const LAYOUT = new Map();
export let layoutReady = Promise.resolve();
try { if (navigator.keyboard && navigator.keyboard.getLayoutMap) layoutReady = navigator.keyboard.getLayoutMap().then((m) => { for (const [code, key] of m) LAYOUT.set(code, String(key).toUpperCase()); }).catch(() => {}); } catch (e) { /* ignoré */ }
const QWERTY_TO_AZERTY = { KeyW: 'Z', KeyA: 'Q', KeyQ: 'A', KeyZ: 'W' };
/** Nom affiché d'une touche physique (ex. KeyW → « Z » sur un clavier AZERTY). */
export function keyLabel(code) {
  const base = code.replace(/^Key/, '');
  if (LAYOUT.size) return LAYOUT.get(code) || base;
  return QWERTY_TO_AZERTY[code] ? `${base} (${QWERTY_TO_AZERTY[code]} en AZERTY)` : base;
}
/** Les quatre touches de déplacement sous leur vrai nom (« ZQSD » en AZERTY). */
export function moveKeysLabel() { return LAYOUT.size ? ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((c) => LAYOUT.get(c) || c.slice(3)).join('') : 'WASD / ZQSD'; }
export function keymapHelp() {
  const K = keyLabel;
  return [
    [`↑ / ${K('KeyW')}`, 'Accélérer'], [`↓ / ${K('KeyS')}`, 'Freiner / marche arrière'], [`← → / ${K('KeyA')} ${K('KeyD')}`, 'Diriger'], ['Espace', 'Frein à main'],
    [`Maj / ${K('KeyE')}`, 'Rapport supérieur'], [`Ctrl / ${K('KeyQ')}`, 'Rapport inférieur'], ['C', 'Changer de caméra'], ['V', 'Vue intérieure'], ['Souris / stick droit', 'Regard libre (vue intérieure)'], [`${K('KeyB')}`, 'Regarder derrière'],
    ['R', 'Remettre la voiture sur la piste'], ['L', 'Phares'], ['H', 'Klaxon'], ['P / Échap', 'Pause'], ['F', 'Mode photo'], ['M', 'Son on/off'], ['T', 'Télémétrie'], ['N', 'Nuit / jour (balade libre)'],
  ];
}

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();     // événements « vient d'être pressé » (consommés par la boucle)
    this.steer = 0; this.throttle = 0; this.brake = 0; this.handbrake = 0;
    this.rawSteer = 0;
    this.shiftUp = false; this.shiftDown = false;
    this.pad = null; this.padActive = false; this.lastPadSteer = 0;
    this.gamepadIndex = -1;
    this.lookBack = false; this.lookX = 0; this.lookY = 0; this._drag = null;
    const uiOpen = () => { const m = document.getElementById('menu'), o = document.getElementById('overlay'); return (m && !m.classList.contains('hidden')) || (o && !o.classList.contains('hidden')); };
    addEventListener('keydown', (e) => {
      const ui = uiOpen();     // menu ouvert : les flèches / Tab / Espace gardent leur rôle de navigation
      if (e.repeat) { if (!ui && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault(); return; }
      this.keys.add(e.code); this.pressed.add(e.code);
      if (!ui && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    // regard libre à la souris (vue intérieure) : glisser, le regard revient au centre au relâchement
    addEventListener('pointerdown', (e) => { if (e.button === 0 && !uiOpen() && e.target.tagName === 'CANVAS') { this._drag = { x: e.clientX, y: e.clientY }; try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* ignoré */ } } });
    addEventListener('pointermove', (e) => { if (this._drag) { this._mx = clamp((e.clientX - this._drag.x) / 260, -1, 1); this._my = clamp(-(e.clientY - this._drag.y) / 300, -1, 1); } });
    const endDrag = () => { this._drag = null; this._mx = 0; this._my = 0; };
    addEventListener('pointerup', endDrag); addEventListener('pointercancel', endDrag);
    addEventListener('blur', () => { this.keys.clear(); this._drag = null; this._mx = 0; this._my = 0; });
    addEventListener('gamepadconnected', (e) => { this.gamepadIndex = e.gamepad.index; });
    addEventListener('gamepaddisconnected', () => { this.gamepadIndex = -1; this.padActive = false; });
  }
  was(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); }
  down(...codes) { return codes.some(c => this.keys.has(c)); }

  /** Calcule les commandes lissées. speed : m/s (pour ralentir le braquage clavier à haute vitesse). */
  update(dt, speed) {
    const k = this.keys;
    // ---- clavier
    let kThr = (k.has('ArrowUp') || k.has('KeyW')) ? 1 : 0;
    let kBrk = (k.has('ArrowDown') || k.has('KeyS')) ? 1 : 0;
    let kSteer = ((k.has('ArrowRight') || k.has('KeyD')) ? 1 : 0) - ((k.has('ArrowLeft') || k.has('KeyA')) ? 1 : 0);
    const kHand = k.has('Space') ? 1 : 0;
    // lissage de la direction au clavier : plus lent à haute vitesse, retour au centre plus rapide
    const vk = 1 / (1 + speed / 45);
    const rateUp = 2.6 * (0.45 + 0.55 * vk), rateDown = 4.2;
    const s = this.kSteer ?? 0;
    let ns;
    if (kSteer !== 0) {
      const toward = Math.sign(kSteer) !== Math.sign(s) && s !== 0 ? rateDown * 1.5 : rateUp;
      ns = s + clamp(kSteer - s, -toward * dt, toward * dt);
    } else ns = s + clamp(-s, -rateDown * dt, rateDown * dt);
    this.kSteer = ns;
    this.kThr = (this.kThr ?? 0) + clamp(kThr - (this.kThr ?? 0), -9 * dt, 6 * dt);
    this.kBrk = (this.kBrk ?? 0) + clamp(kBrk - (this.kBrk ?? 0), -10 * dt, 7 * dt);
    let steer = ns, thr = this.kThr, brk = this.kBrk, hand = kHand;

    // ---- manette
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (const p of pads) if (p && p.connected) { pad = p; break; }
    this.pad = pad;
    if (pad) {
      const ax = (i) => { const v = pad.axes[i] || 0; return Math.abs(v) < 0.08 ? 0 : (v - Math.sign(v) * 0.08) / 0.92; };
      const btn = (i) => pad.buttons[i] ? pad.buttons[i].value : 0;
      const ps = ax(0);
      const pthr = Math.max(btn(7), btn(0) * 0.0);
      const pbrk = btn(6);
      const phand = btn(2) || btn(1) ? 1 : 0;
      const stick = Math.sign(ps) * Math.pow(Math.abs(ps), 1.35);
      if (Math.abs(stick) > 0.02 || pthr > 0.02 || pbrk > 0.02 || phand) this.padActive = true;
      if (this.padActive) { steer = Math.abs(stick) > 0 ? stick : steer; thr = Math.max(thr, pthr); brk = Math.max(brk, pbrk); hand = Math.max(hand, phand); }
      // rapports : gâchettes hautes / croix
      const up = pad.buttons[5]?.pressed, dn = pad.buttons[4]?.pressed;
      if (up && !this._pu) this.pressed.add('PadShiftUp'); this._pu = up;
      if (dn && !this._pd) this.pressed.add('PadShiftDown'); this._pd = dn;
      if (pad.buttons[3]?.pressed && !this._pv) this.pressed.add('KeyC'); this._pv = pad.buttons[3]?.pressed;
      if (pad.buttons[8]?.pressed && !this._pr) this.pressed.add('KeyR'); this._pr = pad.buttons[8]?.pressed;
      if (pad.buttons[9]?.pressed && !this._pp) this.pressed.add('KeyP'); this._pp = pad.buttons[9]?.pressed;
      // navigation dans les menus : croix directionnelle, A = valider, B = retour
      this._pm = this._pm || {};
      for (const [i, name] of [[12, 'PadUp'], [13, 'PadDown'], [14, 'PadLeft'], [15, 'PadRight'], [0, 'PadA'], [1, 'PadB']]) {
        const on = !!pad.buttons[i]?.pressed; if (on && !this._pm[name]) this.pressed.add(name); this._pm[name] = on;
      }
    }
    this.steer = steer; this.throttle = thr; this.brake = brk; this.handbrake = hand;
    this.shiftUp = this.was('ShiftLeft') || this.was('ShiftRight') || this.was('KeyE') || this.was('PadShiftUp');
    this.shiftDown = this.was('ControlLeft') || this.was('ControlRight') || this.was('KeyQ') || this.was('PadShiftDown');
    this.lookBack = k.has('KeyB') || k.has('KeyZ');
    // stick droit : seulement avec la disposition « standard » (sinon, sous Linux, l'axe 2 peut être une gâchette au repos à −1)
    const rs = (i) => { const v = this.pad && this.pad.mapping === 'standard' ? (this.pad.axes[i] || 0) : 0; return Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85; };
    this.lookX = clamp(rs(2) + (this._mx || 0), -1, 1); this.lookY = clamp(-rs(3) + (this._my || 0), -1, 1);
  }

  rumble(strong, weak, ms = 80) {
    const p = this.pad;
    if (!p || !p.vibrationActuator || !this.padActive) return;
    try { p.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }); } catch (e) { /* non supporté */ }
  }
}
