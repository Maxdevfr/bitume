// Menus : principal, configuration de course, garage, réglages, pause, résultats, crédits (en français).
import { CAR_LIST, CARS } from '../sim/cars.js';
import { TRACK_LIST } from '../sim/tracks.js';
import { keymapHelp, moveKeysLabel, layoutReady } from '../input.js';
import { saveSettings } from '../config.js';
import { fmtTime } from '../util.js';

const $ = (id) => document.getElementById(id);
const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };

export const STATS = {
  f458: { power: 570, accel: 3.4, top: 325 }, f458p: { power: 592, accel: 3.2, top: 330 }, cx1: { power: 1060, accel: 2.5, top: 305 },
  // préparations : puissance de la fiche, 0-100 et vitesse de pointe mesurés dans la simulation (tests/cars.test.mjs)
  f458r: { power: 547, accel: 4.6, top: 322 }, f458t: { power: 740, accel: 4.4, top: 321 }, f458d: { power: 582, accel: 4.2, top: 331 },
  cx1t: { power: 1128, accel: 3.0, top: 304 }, cx1r: { power: 802, accel: 3.5, top: 303 },
  av1: { power: 770, accel: 2.9, top: 345 }, sk70: { power: 280, accel: 5.5, top: 235 },
};

export class Menu {
  constructor(game, S, hooks) {
    this.game = game; this.S = S; this.hooks = hooks;
    this.menu = $('menu'); this.overlay = $('overlay');
    this.history = [];
    // navigation au clavier : ↑ ↓ déplacent le focus, Entrée valide (natif), ← → règlent curseurs et listes (natif)
    addEventListener('keydown', (e) => {
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { if (this.navigate(e.code === 'ArrowDown' ? 1 : -1)) e.preventDefault(); }
    }, true);
    // à chaque nouvel écran, on donne le focus au premier bouton (sinon la navigation au clavier ne démarre pas)
    const refocus = () => { for (const root of [this.menu, this.overlay]) if (!root.classList.contains('hidden') && !root.contains(document.activeElement)) { const b = root.querySelector('.btn.primary') || root.querySelector('button, select, input'); if (b) b.focus({ preventScroll: true }); } };
    new MutationObserver(() => queueMicrotask(refocus)).observe(this.menu, { childList: true });
    new MutationObserver(() => queueMicrotask(refocus)).observe(this.overlay, { childList: true });
  }
  get audio() { return this.game.audio; }

  /** Déplace le focus vers l'élément interactif suivant (+1) ou précédent (-1) de l'écran visible. */
  navigate(dir) {
    const root = !this.overlay.classList.contains('hidden') ? this.overlay : !this.menu.classList.contains('hidden') ? this.menu : null;
    if (!root) return false;
    const items = [...root.querySelectorAll('button, select, input')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!items.length) return false;
    const i = items.indexOf(document.activeElement);
    items[i < 0 ? (dir > 0 ? 0 : items.length - 1) : (i + dir + items.length) % items.length].focus({ preventScroll: true });
    return true;
  }
  /** Manette : appelée à chaque image quand un menu est ouvert. */
  padNavigate(inp) {
    if (inp.was('PadDown')) this.navigate(1);
    if (inp.was('PadUp')) this.navigate(-1);
    const a = document.activeElement;
    if (inp.was('PadA') && a && a.tagName === 'BUTTON') a.click();
    if ((inp.was('PadLeft') || inp.was('PadRight')) && a) {
      const d = inp.was('PadRight') ? 1 : -1;
      if (a.tagName === 'INPUT' && a.type === 'range') { a.value = String(+a.value + d * (+a.step || 1) * 2); a.dispatchEvent(new Event('input')); }
      else if (a.tagName === 'SELECT') { const n = a.selectedIndex + d; if (n >= 0 && n < a.options.length) { a.selectedIndex = n; a.dispatchEvent(new Event('change')); } }
      else if (a.tagName === 'INPUT' && a.type === 'checkbox') { a.checked = !a.checked; a.dispatchEvent(new Event('change')); }
    }
    if (inp.was('PadB')) { const back = [...(this.overlay.classList.contains('hidden') ? this.menu : this.overlay).querySelectorAll('button')].find((b) => /Retour|Reprendre/.test(b.textContent)); if (back) back.click(); }
  }
  _show(root) { for (const r of [this.menu, this.overlay]) r.classList.toggle('hidden', r !== root); }
  _hideAll() { this.menu.classList.add('hidden'); this.overlay.classList.add('hidden'); }
  _save() { saveSettings(this.S); }
  _click() { if (this.audio) this.audio.init(); }

  // ---------------------------------------------------------------------------------------------------------------
  main(animate = false) {
    this.game.state = 'menu'; this.game.hud.show(false);
    if (animate) { this.menu.classList.add('enter'); setTimeout(() => this.menu.classList.remove('enter'), 1500); }
    this._show(this.menu);
    const m = this.menu; m.innerHTML = '';
    m.appendChild(el(`<div><div class="logo">BI<b>T</b>UME</div><div class="sub">Simulation de conduite · ${this.game.world.def.name}</div></div>`));
    const b = el('<div class="btns"></div>');
    const add = (label, sub, fn, cls = '') => { const x = el(`<button class="btn ${cls}">${label}${sub ? `<small>${sub}</small>` : ''}</button>`); x.onclick = () => { this._click(); fn(); }; b.appendChild(x); return x; };
    add('Course', 'Départ arrêté contre des pilotes IA', () => this.setup('race'), 'primary');
    add('Contre-la-montre', 'Battez votre meilleur tour — fantôme inclus', () => this.setup('time'));
    add('Balade libre', 'Relief ouvert, heure et météo au choix', () => this.setup('free'));
    add('Réseau local', 'À plusieurs sur le même Wi-Fi, en équipe contre les IA', () => this.session.enter());
    add('Garage', 'Voiture, peinture, aides à la conduite', () => this.garage());
    add('Réglages', 'Qualité graphique, son, commandes', () => this.settings());
    add('Crédits', '', () => this.credits());
    [...b.children].forEach((x, i) => x.style.setProperty('--i', i));   // décalage de l'apparition après l'intro
    m.firstElementChild.appendChild(b);
    m.appendChild(el(`<div style="position:absolute;left:6vw;bottom:22px;color:var(--dim);font-size:15px;letter-spacing:.08em">↑ ↓ ← → ou <span id="mvkeys">${moveKeysLabel()}</span> · manette · F11 plein écran</div>`));
    layoutReady.then(() => { const s = document.getElementById('mvkeys'); if (s) s.textContent = moveKeysLabel(); });
    this.game.menuT = 0;
  }

  // ---------------------------------------------------------------------------------------------------------------
  setup(mode) {
    const S = this.S, m = this.menu; m.innerHTML = '';
    const titles = { race: 'Course', time: 'Contre-la-montre', free: 'Balade libre' };
    const spec = CARS[S.car];
    const wrap = el(`<div class="panel" style="width:min(520px,90vw)"><h2>${titles[mode]}</h2></div>`);
    const row = (label, ctrl) => { const r = el(`<div class="row"><label>${label}</label></div>`); r.appendChild(ctrl); wrap.appendChild(r); return r; };
    const sel = (opts, cur, fn) => { const s = document.createElement('select'); for (const [k, l] of opts) { const o = document.createElement('option'); o.value = k; o.textContent = l; if (String(k) === String(cur)) o.selected = true; s.appendChild(o); } s.onchange = () => fn(s.value); return s; };
    // circuit : le monde est construit une seule fois au démarrage → on recharge la page avec le nouveau circuit
    const cur = this.game.world.def;
    const trow = row('Circuit', sel(TRACK_LIST.map(t => [t.id, t.name]), cur.id, (v) => {
      if (v === cur.id) return;
      S.track = v; this._save();
      const u = new URL(location.href); u.searchParams.delete('track'); location.href = u.href;
    }));
    trow.style.flexWrap = 'wrap';
    trow.appendChild(el(`<div class="hint" style="flex-basis:100%;font-size:12px;opacity:.7;margin-top:4px">${cur.desc || ''}</div>`));
    row('Voiture', sel(CAR_LIST.map(c => [c.id, c.short]), S.car, (v) => { S.car = v; S.paint = 0; this._save(); this.game.prepare(mode === 'race' ? 'free' : mode); this.setup(mode); }));
    if (mode === 'race') {
      const def = this.game.world.def, key = def.laps ? 'lapsLong' : 'laps';   // réglage séparé pour les très longs circuits
      row('Tours', sel([[1, '1'], [2, '2'], [3, '3'], [5, '5'], [8, '8']], S[key] ?? def.laps, v => { S[key] = +v; this._save(); }));
      row('Adversaires', sel([[3, '3'], [5, '5'], [7, '7']], S.aiCount, v => { S.aiCount = +v; this._save(); }));
      row('Niveau des adversaires', sel([[0.4, 'Débutant'], [0.65, 'Confirmé'], [0.85, 'Expert'], [1.0, 'Champion']], S.difficulty, v => { S.difficulty = +v; this._save(); }));
    }
    row('Heure', sel([[7, 'Matin (7 h)'], [13, 'Midi'], [16, 'Après-midi'], [19.7, 'Coucher du soleil'], [20.7, 'Crépuscule'], [22.5, 'Nuit']], S.time, v => { S.time = +v; this._save(); this.game.atmosphere.setTime(+v); }));
    row('Météo', sel([['clair', 'Dégagé'], ['nuageux', 'Nuageux'], ['pluie', 'Pluie'], ['brouillard', 'Brouillard']], S.weather, v => { S.weather = v; this._save(); this.game.atmosphere.setWeather(v, true); }));
    const go = el('<button class="btn primary" style="margin-top:16px;width:100%">Départ</button>');
    go.onclick = () => { this._click(); this.startMode(mode); };
    const back = el('<button class="btn small" style="margin-top:10px">← Retour</button>'); back.onclick = () => { this.game.prepare('free'); this.main(); };
    wrap.appendChild(go); wrap.appendChild(back);
    m.style.alignItems = 'flex-start'; m.appendChild(wrap);
  }

  startMode(mode) {
    const g = this.game, S = this.S;
    if (this.audio) this.audio.init();
    g.atmosphere.setTime(S.time); g.atmosphere.setWeather(S.weather, true); g.curWeather = S.weather;
    g.prepare(mode);
    this._hideAll();
    $('fade').style.opacity = 1;
    setTimeout(() => { g.start(); $('fade').style.opacity = 0; }, 250);
  }

  // ---------------------------------------------------------------------------------------------------------------
  garage() {
    const S = this.S, m = this.menu; m.innerHTML = '';
    const spec = CARS[S.car];
    const left = el('<div style="width:min(440px,90vw);max-height:96vh;overflow:auto;padding-right:6px"></div>');
    const panel = el(`<div class="panel"><div class="cardname">${spec.name}</div><div class="cardesc">${spec.tagline}</div></div>`);
    const st = STATS[spec.id] || STATS.f458;
    const bars = el('<div class="bars"></div>');
    const bar = (l, v, max, txt) => bars.appendChild(el(`<div class="b"><span>${l}</span><i><s style="width:${Math.min(100, v / max * 100)}%"></s></i><b style="width:80px;text-align:right;font-size:14px;color:#fff">${txt}</b></div>`));
    bar('Puissance', st.power, 1100, st.power + ' ch');
    bar('Poids', 2200 - spec.mass, 900, spec.mass + ' kg');
    bar('0–100 km/h', 5 - st.accel, 3, st.accel.toFixed(1) + ' s');
    bar('Vitesse max', st.top, 350, st.top + ' km/h');
    bar('Motricité', (spec.drivetrain.type === 'AWD' || spec.drivetrain.type === 'EV') ? 95 : spec.drivetrain.type === 'RWD' ? 72 : 62, 100, spec.drivetrain.type === 'EV' ? '4×4 élec.' : spec.drivetrain.type);
    panel.appendChild(bars);
    panel.appendChild(el('<div style="margin-top:14px;color:var(--dim);font-size:15px">Peinture</div>'));
    const sw = el('<div class="swatches"></div>');
    spec.paints.forEach((c, i) => { const s = el(`<div class="sw ${i === S.paint ? 'on' : ''}" style="background:${c}"></div>`); s.onclick = () => { S.paint = i; this._save(); this.game.player.visual.setPaint(c); this.game.player.color = c; this.garage(); }; sw.appendChild(s); });
    panel.appendChild(sw);
    // choix de voiture
    const cars = el('<div style="margin-top:6px"></div>');
    for (const c of CAR_LIST) { const b = el(`<button class="btn small" style="${c.id === S.car ? 'border-left-color:var(--acc);background:rgba(255,59,47,.18)' : ''}">${c.short}</button>`); b.onclick = () => { S.car = c.id; S.paint = 0; this._save(); this.game.prepare('free'); this.garage(); }; cars.appendChild(b); }
    panel.appendChild(cars);
    left.appendChild(panel);
    // aides
    const aid = el('<div class="panel" style="margin-top:12px"><h2>Aides à la conduite</h2></div>');
    const chk = (label, key) => { const r = el(`<div class="row"><label>${label}</label><input type="checkbox" ${S[key] ? 'checked' : ''}></div>`); r.querySelector('input').onchange = (e) => { S[key] = e.target.checked; this._save(); }; aid.appendChild(r); };
    chk('ABS (anti-blocage)', 'abs'); chk('Antipatinage (TCS)', 'tcs'); chk('Boîte automatique', 'automatic'); chk('Marche arrière automatique', 'autoReverse');
    const rg = (label, key, min, max, step) => { const r = el(`<div class="row"><label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${S[key]}"></div>`); r.querySelector('input').oninput = (e) => { S[key] = +e.target.value; this._save(); }; aid.appendChild(r); };
    rg('Direction assistée (clavier / manette)', 'steerAssist', 0, 1, 0.05); rg('Braquage selon la vitesse', 'steerSpeed', 0, 1.5, 0.05); rg('Aide au contre-braquage', 'counterSteer', 0, 1, 0.05);
    left.appendChild(aid);
    const back = el('<button class="btn small" style="margin-top:10px">← Retour</button>'); back.onclick = () => this.main(); left.appendChild(back);
    m.style.alignItems = 'flex-start'; m.appendChild(left);
  }

  // ---------------------------------------------------------------------------------------------------------------
  settings(fromPause = false) {
    const S = this.S, host = fromPause ? this.overlay : this.menu; host.innerHTML = '';
    this._show(host);
    const p = el('<div class="panel center"><h2>Réglages</h2></div>');
    const row = (label, ctrl) => { const r = el(`<div class="row"><label>${label}</label></div>`); r.appendChild(ctrl); p.appendChild(r); };
    const sel = (opts, cur, fn) => { const s = document.createElement('select'); for (const [k, l] of opts) { const o = document.createElement('option'); o.value = k; o.textContent = l; if (String(k) === String(cur)) o.selected = true; s.appendChild(o); } s.onchange = () => fn(s.value); return s; };
    const range = (v, min, max, step, fn) => { const i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = v; i.oninput = () => fn(+i.value); return i; };
    row('Qualité graphique', sel([['auto', 'Auto (recommandé)'], ['bas', 'Bas'], ['moyen', 'Moyen'], ['haut', 'Haut'], ['ultra', 'Ultra']], S.quality, (v) => { S.quality = v; this._save(); this.hooks.applyQuality(v === 'auto' ? 'moyen' : v, true); }));
    row('Unités', sel([['kmh', 'km/h'], ['mph', 'mph']], S.units, v => { S.units = v; this._save(); }));
    row('Champ de vision', range(S.fov, 50, 85, 1, v => { S.fov = v; this._save(); }));
    row('Rétroviseurs (touche G)', sel([[1, 'Activés'], [0, 'Désactivés']], S.mirror === false ? 0 : 1, v => { S.mirror = !!+v; this._save(); }));
    row('Volume général', range(S.volume, 0, 1, 0.05, v => { S.volume = v; this._save(); if (this.audio) this.audio.setVolume(v); }));
    row('Volume moteur', range(S.engineVol, 0, 1.5, 0.05, v => { S.engineVol = v; this._save(); }));
    const keys = el('<div style="margin-top:14px"><h2>Commandes</h2><div class="keys"></div></div>');
    const kk = keys.querySelector('.keys');
    for (const [k, d] of keymapHelp()) { kk.appendChild(el(`<b>${k}</b>`)); kk.appendChild(el(`<span>${d}</span>`)); }
    keys.appendChild(el('<p style="margin-top:10px;color:var(--dim);font-size:15px">Manette : gâchette droite = accélérateur, gauche = frein, stick = direction, X/B = frein à main, LB/RB = rapports, Y = caméra, Select = replacer.</p>'));
    p.appendChild(keys);
    const back = el('<button class="btn small" style="margin-top:12px">← Retour</button>'); back.onclick = () => fromPause ? this._pausePanel() : this.main(); p.appendChild(back);
    host.style.alignItems = ''; host.appendChild(p);
  }

  credits() {
    const m = this.menu; m.innerHTML = '';
    const p = el(`<div class="panel center"><h2>Crédits</h2>
<p style="line-height:1.45;font-size:16px">
<b>BITUME</b> — moteur de jeu, physique de conduite, génération du circuit et du relief, IA, audio : code original (JavaScript + three.js).<br><br>
<b>Ferrari 458 Italia</b> — modèle 3D par <i>vicent091036</i> (Sketchfab), fourni dans les exemples de three.js. Licence d'origine non revérifiée : à contrôler avant toute diffusion publique.<br>
<b>Concept CX-1</b> — « Car Concept » de Khronos, par Eric Chadwick (DGG), licence CC-BY 4.0.<br>
<b>Lamborghini Aventador</b> — « Lamborghini Aventador with Interior » par <i>blackcube4</i> (Sketchfab), licence CC-BY 4.0, modifié.<br>
<b>Nissan Skyline 1970</b> — « 1970 Nissan Skyline - High Poly Interior » par <i>marc.edouard.lepine17</i> (Sketchfab), licence CC-BY 4.0, modifié.<br>
<b>Circuit du Mans</b> — tracé © les contributeurs OpenStreetMap (ODbL), relief IGN RGE ALTI (Licence Ouverte) ; grande roue « Ferris Wheel » par <i>KaitlynAndrus</i> et « Large Caravan » par <i>rhcreations</i> (Sketchfab, CC-BY 4.0, modifiés) ; pneus, murets et grillage : Poly Haven (CC0).<br>
<b>three.js</b> (MIT) — mrdoob et contributeurs.<br>
<b>Textures</b> — Poly Haven (CC0) : forrest_ground_01, rocky_terrain_02, brown_mud_dry, rock_face_03, gravelly_sand, asphalt_02 ; arbres, buissons, herbe et ciel photographié.<br>
<b>Polices</b> — Orbitron et Rajdhani (SIL OFL).<br><br>
Tous les noms de marques sont la propriété de leurs détenteurs ; les sponsors affichés sont fictifs.</p>
<button class="btn small" id="cb">← Retour</button></div>`);
    p.querySelector('#cb').onclick = () => this.main();
    m.style.alignItems = ''; m.appendChild(p);
  }

  // ---------------------------------------------------------------------------------------------------------------
  pause() {
    const g = this.game;
    if (g.netRace) return this.session.togglePause();
    if (g.state === 'paused') return this.resume();
    g.prevState = g.state; g.state = 'paused';
    this._pausePanel();
  }
  _pausePanel() {
    const g = this.game;
    this._show(this.overlay);
    const o = this.overlay; o.innerHTML = '';
    o.style.background = 'rgba(5,7,10,.62)';
    const p = el('<div class="panel center" style="width:min(380px,90vw)"><h2>Pause</h2></div>');
    const b = el('<div class="btns" style="width:100%"></div>');
    const add = (l, fn, cls = '') => { const x = el(`<button class="btn ${cls}">${l}</button>`); x.onclick = fn; b.appendChild(x); };
    add('Reprendre', () => this.resume(), 'primary');
    add('Recommencer', () => { this._hideAll(); const mode = g.mode; g.prepare(mode); setTimeout(() => g.start(), 100); });
    add('Réglages', () => this.settings(true));
    add('Menu principal', () => { g.hud.show(false); g.prepare('free'); this.overlay.style.background = ''; this.main(); });
    p.appendChild(b); o.appendChild(p);
    if (g.audio && g.audio.master) g.audio.master.gain.setTargetAtTime(0.0, g.audio.ctx.currentTime, 0.05);
  }
  resume() {
    const g = this.game; this._hideAll(); this.overlay.style.background = '';
    g.state = g.prevState || 'racing'; g.sim.acc = 0;
    if (g.audio && g.audio.master && !g.audio.muted) g.audio.master.gain.setTargetAtTime(this.S.volume, g.audio.ctx.currentTime, 0.1);
  }

  results() {
    const g = this.game;
    if (g.netRace) return this.session.results();
    g.state = 'finished';
    this._show(this.overlay); const o = this.overlay; o.innerHTML = ''; o.style.background = 'rgba(5,7,10,.7)';
    const res = g.results();
    let rows = '';
    for (const r of res) rows += `<tr class="${r.me ? 'me' : ''}"><td class="n">${r.pos}</td><td>${r.name}</td><td class="n">${r.total != null ? fmtTime(r.total) : '—'}</td><td class="n">${fmtTime(r.best)}</td></tr>`;
    // course : verdict, podium (2e, 1er, 3e) et statistiques
    let head = '<h2>Résultats</h2>', stats = '';
    const me = res.find((r) => r.me);
    if (g.mode === 'race' && me) {
      const verdict = me.pos === 1 ? 'VICTOIRE !' : me.pos <= 3 ? 'PODIUM !' : `${me.pos}e PLACE`;
      const step = (r) => (r ? `<div class="p${r.pos}${r.me ? ' me' : ''}"><b>${r.pos}</b><span>${r.name}</span></div>` : '');
      head = `<div class="verdict">${verdict}</div><div class="podium">${step(res[1])}${step(res[0])}${step(res[2])}</div>`;
      const f = g.feel || { vmax: 0, passes: 0 }, mph = g.S.units === 'mph';
      stats = `<div class="stats"><div><b>${Math.round(f.vmax * (mph ? 2.23694 : 3.6))}</b><span>${mph ? 'mph' : 'km/h'} maxi</span></div><div><b>${f.passes}</b><span>dépassements</span></div><div><b>${fmtTime(me.best)}</b><span>meilleur tour</span></div></div>`;
    }
    const p = el(`<div class="panel center">${head}<table><tr><th>Pos</th><th>Pilote</th><th>Temps</th><th>Meilleur tour</th></tr>${rows}</table>${stats}
      <div style="margin-top:16px"><button class="btn small primary" id="rr">Rejouer</button><button class="btn small" id="rm">Menu principal</button></div></div>`);
    p.querySelector('#rr').onclick = () => { this._hideAll(); o.style.background = ''; const mode = g.mode; g.prepare(mode); setTimeout(() => g.start(), 100); };
    p.querySelector('#rm').onclick = () => { g.hud.show(false); o.style.background = ''; g.prepare('free'); this.main(); };
    o.appendChild(p);
  }
}
