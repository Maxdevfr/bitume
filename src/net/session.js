// Jeu en réseau local : salon, départ commun, course (équipe des joueurs contre les IA), arrivée.
// Le serveur (serve.py) ne fait que relayer : chaque joueur simule sa voiture, l'hôte simule les IA.
import { CARS, CAR_LIST } from '../sim/cars.js';
import { TRACK_LIST } from '../sim/tracks.js';
import { fmtTime } from '../util.js';
import { saveSettings } from '../config.js';
import { encodeCar, validState } from './remote.js';

const TIMES = [[7, 'Matin (7 h)'], [13, 'Midi'], [16, 'Après-midi'], [19.7, 'Coucher du soleil'], [20.7, 'Crépuscule'], [22.5, 'Nuit']];
const WEATHERS = [['clair', 'Dégagé'], ['nuageux', 'Nuageux'], ['pluie', 'Pluie'], ['brouillard', 'Brouillard']];
const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
const MAX_CARS = 8;

// tout ce qui vient du réseau est vérifié (les noms finissent dans du HTML)
const cleanName = (n) => String(n ?? '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 14) || 'Joueur';
const cleanCar = (c) => (Object.hasOwn(CARS, c) ? c : 'f458');
const cleanInt = (v, min, max, def) => (Number.isFinite(+v) ? Math.max(min, Math.min(max, Math.round(+v))) : def);
const pick = (v, list, def) => (list.some(([k]) => k === v) ? v : def);

export async function netInfo() {
  try { const r = await fetch('/net/info', { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
}

const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
const select = (opts, cur, fn) => {
  const s = document.createElement('select');
  for (const [k, l] of opts) { const o = document.createElement('option'); o.value = k; o.textContent = l; o.selected = String(k) === String(cur); s.appendChild(o); }
  s.onchange = () => fn(s.value);
  return s;
};

export class NetSession {
  constructor(game, menu, S) {
    this.game = game; this.menu = menu; this.S = S;
    this.ws = null; this.id = 0; this.host = false; this.hostId = 0;
    this.players = new Map();         // id → { name, car, paint }
    this.cfg = null; this.urls = []; this.view = 'off';   // off | lobby | loading | race
    this.pending = null; this.sendT = 0;
  }

  get active() { return !!this.ws; }
  _me() { const S = this.S; return { name: cleanName(S.netName), car: cleanCar(S.car), paint: S.paint | 0 }; }
  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }

  // ---- connexion -----------------------------------------------------------------------------------------------
  async enter() {
    this.menu._click();
    let info = await netInfo();
    if (!info) return this._message('Réseau indisponible', 'Ferme complètement le jeu (et sa fenêtre de terminal) puis relance ./lancer.sh.');
    if (info.role === 'host') {
      try { const r = await fetch('/net/open', { method: 'POST' }); if (!r.ok) throw new Error(r.status); info = await r.json(); } catch (e) { return this._message('Impossible d’ouvrir la partie', 'Le serveur n’a pas pu ouvrir de port sur le réseau.'); }
    }
    this.urls = info.urls || [];
    if (!this.S.netName) this.S.netName = info.role === 'host' ? 'Hôte' : 'Invité';
    if (!this.ws) this._connect(); else this.lobby();
  }

  _connect() {
    const ws = this.ws = new WebSocket(`ws://${location.host}/net/ws`);
    ws.onmessage = (e) => { if (ws !== this.ws) return; let d; try { d = JSON.parse(e.data); } catch (err) { return; } if (d && d.m) this._on(d.from, d.m); };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.ws = null; this.players.clear(); this.cfg = null;
      if (this.view !== 'off') { this._endRace(); this._message('Connexion perdue', 'La partie a été fermée ou le réseau a coupé.'); }
    };
    this._message('Connexion…', '');
    this.view = 'lobby';
  }

  async leave() {
    const ws = this.ws, wasHost = this.host;
    this._endRace();
    this.ws = null; this.view = 'off'; this.players.clear(); this.cfg = null;
    if (ws) ws.close();
    if (wasHost) { try { await fetch('/net/close', { method: 'POST' }); } catch (e) { /* serveur parti */ } }
    this._toGarage();
    this.menu.main();
  }

  _on(from, m) {
    const g = this.game;
    if (from === 0) {   // messages du serveur
      if (m.t === 'welcome') {
        this.id = m.id; this.host = !!m.host;
        this.hostId = this.host ? m.id : (m.peers.find((p) => p.host)?.id ?? 0);
        this.players.set(this.id, this._me());
        if (this.host) this.cfg = this._hostCfg();
        this.send({ t: 'hello', ...this._me() });
        this.lobby();
      } else if (m.t === 'join') {
        if (m.host) this.hostId = m.id;
        this.send({ t: 'hello', ...this._me() });
        if (this.host) this.send({ t: 'cfg', ...this.cfg, racing: this.view !== 'lobby' });
      } else if (m.t === 'leave') {
        this.players.delete(m.id);
        if (m.host) { this.hostId = 0; this.cfg = null; if (this.view !== 'lobby') { this._endRace(); this._toGarage(); } this.view = 'lobby'; }
        else this._removeCar('p' + m.id);
        if (this.view === 'lobby') this._refresh();
        else if (this.view === 'loading' && this.host) this._maybeGo();
      }
      return;
    }
    const fromHost = from === this.hostId;
    switch (m.t) {
      case 'hello':
        this.players.set(from, { name: cleanName(m.name), car: cleanCar(m.car), paint: cleanInt(m.paint, 0, 20, 0) });
        if (this.view === 'lobby') this._refresh();
        break;
      case 'cfg':
        if (!fromHost) break;
        this.cfg = this._cleanCfg(m); this.cfg.racing = !!m.racing;
        if (this.cfg.track !== g.world.def.id) { this._reload(this.cfg.track); break; }   // le monde se construit au chargement
        if (this.view === 'lobby') this._refresh();
        break;
      case 'start': if (fromHost) this._prepareRace(m); break;
      case 'ready': if (this.host && this.pending) { this.pending.add(from); this._maybeGo(); } break;
      case 'go': if (fromHost && this.view === 'loading' && (m.seq | 0) === this.seq) this._go(); break;
      case 's': if (this.view !== 'lobby' && Array.isArray(m.c)) this._receive(from, m.c); break;
      case 'quit': this._removeCar('p' + from); break;
      case 'lobby': if (fromHost) { if (this.cfg) this.cfg.racing = false; if (this.view !== 'lobby') { this._endRace(); this._toGarage(); } this.lobby(); } break;
    }
  }

  // ---- salon ---------------------------------------------------------------------------------------------------
  _hostCfg() {
    const S = this.S, w = this.game.world.def;
    return { track: w.id, laps: w.laps ? 1 : cleanInt(S.laps, 1, 8, 3), ai: cleanInt(S.netAI ?? 3, 0, 7, 3), difficulty: S.difficulty, time: S.time, weather: S.weather };
  }

  _cleanCfg(m) {
    return {
      track: TRACK_LIST.some((t) => t.id === m.track) ? m.track : this.game.world.def.id,
      laps: cleanInt(m.laps, 1, 8, 3), ai: cleanInt(m.ai, 0, 7, 0), difficulty: Math.max(0, Math.min(1, +m.difficulty || 0)),
      time: pick(+m.time, TIMES, 16), weather: pick(m.weather, WEATHERS, 'clair'),
    };
  }

  _reload(track) {
    const u = new URL(location.href);
    u.searchParams.set('track', track); u.searchParams.set('net', '1');
    this.view = 'off';
    location.href = u.href;
  }

  _toGarage() {
    const g = this.game;
    this.menu.overlay.style.background = '';
    g.netRace = false; g.netOverlay = false;
    g.hud.show(false); g.prepare('free');
  }

  _message(title, text) {
    const menu = this.menu, m = menu.menu;
    menu.game.state = 'menu'; menu._show(m); m.innerHTML = ''; m.style.alignItems = '';
    const p = el(`<div class="panel center" style="width:min(460px,90vw)"><h2></h2><p></p><button class="btn small">← Menu principal</button></div>`);
    p.querySelector('h2').textContent = title; p.querySelector('p').textContent = text;
    p.querySelector('button').onclick = () => this.leave();
    m.appendChild(p);
  }

  lobby() {
    const menu = this.menu, m = menu.menu, S = this.S, g = this.game;
    this.view = 'lobby'; g.state = 'menu'; g.hud.show(false);
    this.players.set(this.id, this._me());
    menu._show(m);
    m.innerHTML = ''; m.style.alignItems = 'flex-start';
    const wrap = el('<div class="panel netpanel"><h2>Réseau local</h2></div>');
    const row = (label, ctrl) => { const r = el(`<div class="row"><label>${label}</label></div>`); r.appendChild(ctrl); wrap.appendChild(r); };
    if (this.host) {
      const url = this.urls[0];
      wrap.appendChild(el(`<div class="netaddr">${url ? `Sur l’autre ordinateur, ouvrir dans le navigateur :<b>${url.replace(/\/$/, '')}</b><small>même Wi-Fi ou même box · clavier ou manette</small>` : 'Aucun réseau détecté : connecte-toi au Wi-Fi puis reviens ici.'}</div>`));
    }
    const foot = el('<div class="netfoot"></div>');   // toujours visible, même si le panneau défile
    wrap.appendChild(el('<div class="netlist"></div>'));
    const name = el('<input type="text" id="netname" maxlength="14" spellcheck="false">');
    name.value = S.netName || '';
    name.onchange = () => { S.netName = cleanName(name.value); name.value = S.netName; saveSettings(S); this.players.set(this.id, this._me()); this.send({ t: 'hello', ...this._me() }); this._refresh(); };
    name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); name.blur(); } };
    name.onkeyup = (e) => e.stopPropagation();
    name.onfocus = () => name.select();   // on remplace son pseudo en tapant
    row('Pseudo', name);
    row('Voiture', select(CAR_LIST.map((c) => [c.id, c.short]), S.car, (v) => { S.car = v; S.paint = 0; saveSettings(S); g.prepare('free'); this.send({ t: 'hello', ...this._me() }); this.lobby(); }));
    const paints = CARS[cleanCar(S.car)].paints;
    const sw = el('<div class="swatches"></div>');
    paints.forEach((c, i) => { const s = el(`<div class="sw ${i === S.paint ? 'on' : ''}" style="background:${c}"></div>`); s.onclick = () => { S.paint = i; saveSettings(S); g.player.visual.setPaint(c); this.send({ t: 'hello', ...this._me() }); this.lobby(); }; sw.appendChild(s); });
    wrap.appendChild(sw);
    if (this.host) {
      const set = (key, value) => { this.cfg[key] = value; this.send({ t: 'cfg', ...this.cfg, racing: false }); };
      row('Circuit', select(TRACK_LIST.map((t) => [t.id, t.name]), this.cfg.track, (v) => { S.track = v; saveSettings(S); this.send({ t: 'cfg', ...this.cfg, track: v }); this._reload(v); }));
      row('Tours', select([[1, '1'], [2, '2'], [3, '3'], [5, '5'], [8, '8']], this.cfg.laps, (v) => set('laps', +v)));
      row('Adversaires IA', select([[0, 'Aucun'], [1, '1'], [3, '3'], [5, '5']], this.cfg.ai, (v) => { S.netAI = +v; saveSettings(S); set('ai', +v); }));
      row('Niveau des IA', select([[0.4, 'Débutant'], [0.65, 'Confirmé'], [0.85, 'Expert'], [1.0, 'Champion']], this.cfg.difficulty, (v) => set('difficulty', +v)));
      row('Heure', select(TIMES, this.cfg.time, (v) => { set('time', +v); g.atmosphere.setTime(+v); }));
      row('Météo', select(WEATHERS, this.cfg.weather, (v) => { set('weather', v); g.atmosphere.setWeather(v, true); }));
      const go = el('<button class="btn primary netgo">Départ<small></small></button>');
      go.onclick = () => this._launch();
      foot.appendChild(go);
    } else wrap.appendChild(el('<div class="netwait"></div>'));
    const back = el(`<button class="btn small" style="margin-top:10px">← ${this.host ? 'Fermer la partie' : 'Quitter'}</button>`);
    back.onclick = () => this.leave();
    foot.appendChild(back);
    wrap.appendChild(foot);
    m.appendChild(wrap);
    this._refresh();
  }

  /** Met à jour ce qui change au salon sans reconstruire le panneau (pseudo en cours de saisie, liste ouverte). */
  _refresh() {
    const wrap = this.menu.menu.querySelector('.netpanel');
    if (!wrap) return this.lobby();
    wrap.querySelector('.netlist').innerHTML = [...this.players].map(([id, p]) => `<div class="${id === this.id ? 'me' : ''}"><b>${p.name}</b><span>${CARS[p.car].short}${id === this.hostId ? ' · hôte' : ''}</span></div>`).join('');
    const go = wrap.querySelector('.netgo small');
    if (go) go.textContent = this.players.size < 2 ? 'personne d’autre pour l’instant' : `${this.players.size} joueurs`;
    const wait = wrap.querySelector('.netwait'), c = this.cfg;
    if (wait) wait.innerHTML = !this.hostId ? 'En attente de l’hôte…' : c && c.racing ? 'Course en cours — la prochaine est pour toi.' : `${c ? `${TRACK_LIST.find((t) => t.id === c.track).name} · ${c.laps} tour${c.laps > 1 ? 's' : ''} · ${c.ai} IA<br>` : ''}L’hôte lance le départ.`;
  }

  // ---- départ --------------------------------------------------------------------------------------------------
  _launch() {
    if (this.view !== 'lobby' || !this.host) return;
    this.seq = (this.seq || 0) + 1;
    this.players.set(this.id, this._me());
    const humans = [...this.players].slice(0, MAX_CARS);
    const nAI = Math.min(this.cfg.ai, MAX_CARS - humans.length);
    const grid = [];
    // les IA devant, les joueurs ensemble derrière : à eux de remonter
    for (let i = 0; i < nAI; i++) grid.push({ cid: 'a' + i, ai: i, car: this._me().car });
    for (const [id, p] of humans) grid.push({ cid: 'p' + id, id, ...p });
    const m = { t: 'start', cfg: this.cfg, grid, seq: this.seq };
    this.pending = new Set([this.id]);
    this.expected = new Set(humans.map(([id]) => id));
    this.send(m);
    this._prepareRace(m);
    clearTimeout(this.goTimer);
    this.goTimer = setTimeout(() => this._forceGo(), 20000);
  }

  _prepareRace(m) {
    if (!Array.isArray(m.grid)) return;
    this.seq = m.seq | 0; const seq = this.seq;
    const g = this.game, cfg = this._cleanCfg(m.cfg || {});
    const grid = m.grid.slice(0, MAX_CARS).map((e) => ({
      cid: String(e.cid), me: e.id === this.id, ai: Number.isInteger(e.ai) ? e.ai : null,
      name: cleanName(e.name), car: cleanCar(e.car), paint: cleanInt(e.paint, 0, 20, 0),
    }));
    if (!grid.some((e) => e.me)) return;
    if (cfg.track !== g.world.def.id) return this._reload(cfg.track);
    this.cfg = cfg; this.view = 'loading';
    this.menu._hideAll(); this.menu.overlay.style.background = '';
    const fade = document.getElementById('fade');
    fade.style.opacity = 1;
    setTimeout(() => {
      if (this.view !== 'loading' || this.seq !== seq) return;
      g.atmosphere.setTime(cfg.time); g.atmosphere.setWeather(cfg.weather, true); g.curWeather = cfg.weather;
      g.prepareNet(grid, cfg, this.host);
      g.hud.show(true); fade.style.opacity = 0;
      g.hud.message('En attente des autres joueurs…', 30000, true);
      if (this.host) this._maybeGo(); else this.send({ t: 'ready' });
    }, 250);
  }

  _maybeGo() {
    if (!this.pending || this.view !== 'loading' || !this.game.netRace) return;
    for (const id of this.expected) if (this.players.has(id) && !this.pending.has(id)) return;
    this._forceGo();
  }

  _forceGo() {
    clearTimeout(this.goTimer);
    if (this.view !== 'loading') return;
    this.pending = null;
    this.send({ t: 'go', seq: this.seq });
    this._go();
  }

  _go() {
    if (!this.game.netRace) return;
    this.view = 'race';
    document.getElementById('fade').style.opacity = 0;
    this.game.hud.message('', 1);
    this.game.start();
  }

  // ---- course --------------------------------------------------------------------------------------------------
  /** Appelé chaque image : envoie nos voitures ~30 fois par seconde. */
  tick(dt) {
    if (this.view !== 'race' || (this.sendT -= dt) > 0) return;
    this.sendT = Math.max(0, this.sendT + 1 / 30);
    const mine = this.game.racers.filter((r) => !r.remote);
    this.send({ t: 's', c: mine.map(encodeCar) });
    if (this.resultsOpen && (this.resultsT = (this.resultsT || 0) + 1) % 15 === 0) this.results();
  }

  _receive(from, cars) {
    for (const a of cars) {
      if (!validState(a)) continue;
      if (a[0] !== 'p' + from && !(from === this.hostId && a[0][0] === 'a')) continue;   // chacun n'envoie que ses voitures
      const r = this.game.racers.find((x) => x.cid === a[0]);
      if (r && r.remote) r.receive(a);
    }
  }

  _removeCar(cid) { if (this.game.netRace) this.game.removeRacer(cid); }

  _endRace() {
    clearTimeout(this.goTimer);
    this.pending = null; this.resultsOpen = false; this.shown = null;
    const g = this.game;
    if (g.netRace || this.view === 'loading') { g.netRace = false; g.netOverlay = false; document.getElementById('fade').style.opacity = 0; }
  }

  /** Échap pendant la course : un menu par-dessus, sans figer la course (l'IA tient le volant). */
  togglePause() {
    const g = this.game, menu = this.menu, o = menu.overlay;
    if (this.resultsOpen) return;
    if (g.netOverlay) { g.netOverlay = false; menu._hideAll(); o.style.background = ''; return; }
    g.netOverlay = true;
    menu._show(o); o.innerHTML = ''; o.style.background = 'rgba(5,7,10,.5)';
    const p = el('<div class="panel center" style="width:min(380px,90vw)"><h2>Course en réseau</h2><p>La course continue : l’IA conduit pour toi.</p></div>');
    const add = (label, fn, cls = '') => { const b = el(`<button class="btn ${cls}" style="width:100%">${label}</button>`); b.onclick = fn; p.appendChild(b); };
    add('Reprendre', () => this.togglePause(), 'primary');
    if (this.host) add('Arrêter la course (tout le monde)', () => this._backToLobby());
    else add('Abandonner', () => { this.send({ t: 'quit' }); this._endRace(); this._toGarage(); this.lobby(); });
    add('Quitter le réseau', () => this.leave());
    o.appendChild(p);
  }

  _backToLobby() {
    this.send({ t: 'lobby' });
    this.send({ t: 'cfg', ...this.cfg, racing: false });   // pour ceux arrivés pendant la course
    this._endRace(); this._toGarage(); this.lobby();
  }

  results() {
    const g = this.game, menu = this.menu, o = menu.overlay;
    if (this.view !== 'race') return;
    this.resultsOpen = true; g.netOverlay = true;
    const res = g.results(), L = res.length;
    const pts = (list) => list.reduce((s, r) => s + (POINTS[r.pos - 1] || 0), 0) / list.length;
    const team = res.filter((r) => r.human), ai = res.filter((r) => !r.human);
    const done = res.every((r) => r.total != null);
    let head = '<h2>Arrivée</h2>';
    if (ai.length) {
      const a = pts(team), b = pts(ai), fmt = (x) => x.toFixed(1).replace('.', ',');
      const verdict = !done ? 'EN COURSE…' : a > b ? 'ÉQUIPE VICTORIEUSE !' : a < b ? 'LES IA L’EMPORTENT' : 'ÉGALITÉ';
      head = `<div class="verdict">${verdict}</div><div class="teams"><div class="${a >= b ? 'up' : ''}"><b>${fmt(a)}</b><span>votre équipe</span></div><div class="${b > a ? 'up' : ''}"><b>${fmt(b)}</b><span>les IA</span></div></div><p class="teamnote">points moyens par pilote</p>`;
    } else if (res[0]) head = `<div class="verdict">${res[0].me ? 'VICTOIRE !' : `${res[0].name} GAGNE`}</div>`;
    let rows = '';
    for (const r of res.slice(0, L)) rows += `<tr class="${r.me ? 'me' : ''}"><td class="n">${r.pos}</td><td>${r.name}${r.human ? '' : ' <small>IA</small>'}</td><td class="n">${r.total != null ? fmtTime(r.total) : '—'}</td><td class="n">${fmtTime(r.best)}</td></tr>`;
    const html = head + rows + this.host;
    if (html === this.shown && o.querySelector('.netbtns')) return;
    this.shown = html;
    menu._show(o); o.innerHTML = ''; o.style.background = 'rgba(5,7,10,.7)';
    const p = el(`<div class="panel center">${head}<table><tr><th>Pos</th><th>Pilote</th><th>Temps</th><th>Meilleur tour</th></tr>${rows}</table><div class="netbtns" style="margin-top:16px"></div></div>`);
    const box = p.querySelector('.netbtns');
    const add = (label, fn, cls = '') => { const b = el(`<button class="btn small ${cls}">${label}</button>`); b.onclick = fn; box.appendChild(b); };
    if (this.host) add('Retour au salon (tout le monde)', () => this._backToLobby(), 'primary');
    else box.appendChild(el('<div class="netwait">L’hôte ramène tout le monde au salon.</div>'));
    add('Quitter le réseau', () => this.leave());
    o.appendChild(p);
  }
}
