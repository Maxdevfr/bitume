// HUD : compteur (canvas), vitesse, rapport, chronos, mini-carte, aides, télémétrie, messages.
import { fmtTime } from '../util.js';
import { clamp } from '../util.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(world) {
    this.world = world;
    this.root = $('hud');
    this.gauge = $('gauge'); this.gctx = this.gauge.getContext('2d');
    this.mini = $('mini'); this.mctx = this.mini.getContext('2d');
    this.el = {
      spd: $('spd'), unit: $('unit'), gear: $('gear'), pos: $('pos'), lap: $('lap'), tNow: $('tNow'), tLast: $('tLast'), tBest: $('tBest'), tDelta: $('tDelta'), dLab: $('dLab'),
      msg: $('hudMsg'), abs: $('chABS'), tcs: $('chTCS'), auto: $('chAUTO'), cam: $('chCAM'), telem: $('hudTelem'), hint: $('hint'), times: $('times'), lights: $('lightsBar'), wrong: $('wrongway'),
    };
    this.units = 'kmh'; this.showTelem = false; this.msgTimer = 0;
    this._lastSpd = ''; this._lastGear = '';
    this._buildMini();
  }

  _buildMini() {
    const tr = this.world.track, b = tr.bounds, pad = 14, S = 380;
    this.mapScale = Math.min((S - 2 * pad) / (b.x1 - b.x0), (S - 2 * pad) / (b.z1 - b.z0));
    this.mapOx = (S - (b.x1 - b.x0) * this.mapScale) / 2 - b.x0 * this.mapScale;
    this.mapOz = (S - (b.z1 - b.z0) * this.mapScale) / 2 - b.z0 * this.mapScale;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    g.lineJoin = 'round'; g.lineCap = 'round';
    const path = () => { g.beginPath(); for (let i = 0; i <= tr.n; i += 2) { const k = i % tr.n; const x = tr.x[k] * this.mapScale + this.mapOx, y = tr.z[k] * this.mapScale + this.mapOz; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); };
    g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 12; path(); g.stroke();
    g.strokeStyle = '#d7dbe2'; g.lineWidth = 7; path(); g.stroke();
    g.strokeStyle = '#2a2f38'; g.lineWidth = 4.5; path(); g.stroke();
    // départ
    const p = tr.at(0); g.fillStyle = '#fff'; g.fillRect(p[0] * this.mapScale + this.mapOx - 7, p[1] * this.mapScale + this.mapOz - 2, 14, 4);
    this.miniBase = c;
  }

  show(v) { this.root.classList.toggle('hidden', !v); }

  /** Grande annonce glissante (dépassement, dernier tour). */
  /** Pseudos des autres joueurs, posés au-dessus de leur voiture. list : [{ name, x, y, d }] en fractions d'écran. */
  tags(list) {
    const box = this.tagBox || (this.tagBox = document.getElementById('tags'));
    while (box.children.length < list.length) box.appendChild(document.createElement('div'));
    for (let i = 0; i < box.children.length; i++) {
      const e = box.children[i], t = list[i];
      e.style.display = t ? '' : 'none';
      if (!t) continue;
      if (e.textContent !== t.name) e.textContent = t.name;
      e.style.left = (t.x * 100).toFixed(2) + '%'; e.style.top = (t.y * 100).toFixed(2) + '%';
      e.style.opacity = Math.max(0.35, 1 - t.d / 220).toFixed(2);
    }
  }
  banner(title, sub, kind) {
    const b = $('banner');
    b.firstElementChild.textContent = title; b.lastElementChild.textContent = sub;
    b.className = ''; void b.offsetWidth; b.className = 'go ' + kind;
  }
  /** Écarts de course : { name, gap } ou null. */
  gaps(ahead, behind) {
    const row = (o, sign) => (o ? `<span>${o.name}</span><b>${sign}${o.gap.toFixed(1)}</b>` : '');
    const html = row(ahead, '−') + (ahead || behind ? '<span class="me">Vous</span><b></b>' : '') + row(behind, '+');
    if (html !== this._gaps) { this._gaps = html; $('gaps').innerHTML = html; }
  }
  /** Jauge d'aspiration (0..1). */
  draft(k) {
    const on = k > 0.12;
    if (on !== this._draftOn) { this._draftOn = on; $('draft').classList.toggle('on', on); }
    if (on) $('draftBar').style.transform = `scaleX(${k.toFixed(2)})`;
  }

  setMode(mode) { this.gaps(null, null); this.draft(0); $('banner').className = ''; this.mode = mode; this.el.times.classList.toggle('hidden', mode === 'free'); this.el.pos.classList.toggle('hidden', mode !== 'race'); }

  message(text, ms = 1600, small = false) {
    const m = this.el.msg; m.textContent = text; m.classList.toggle('small', small === true); m.classList.toggle('tiny', small === 'tiny'); m.classList.add('show'); this.msgTimer = ms / 1000;
  }
  hint(text) { this.el.hint.textContent = text || ''; }
  lights(n, go = false) {
    const l = this.el.lights; l.classList.toggle('hidden', n < 0);
    [...l.children].forEach((c, i) => { c.className = go ? 'go' : (i < n ? 'on' : ''); });
  }

  update(dt, d) {
    const { v, race } = d;
    if (this.msgTimer > 0) { this.msgTimer -= dt; if (this.msgTimer <= 0) this.el.msg.classList.remove('show'); }
    // ---- vitesse / rapport
    const k = this.units === 'mph' ? 2.23694 : 3.6;
    const spd = Math.round(Math.abs(v.vFwd) * k);
    if (String(spd) !== this._lastSpd) { this.el.spd.textContent = spd; this._lastSpd = String(spd); }
    const gl = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear);
    if (gl !== this._lastGear) { this.el.gear.textContent = gl; this.el.gear.className = v.gear < 0 ? 'rev' : v.gear === 0 ? 'neutral' : ''; this._lastGear = gl; }
    this.el.unit.textContent = this.units === 'mph' ? 'mph' : 'km/h';
    this.drawGauge(v);
    if ((this._mf = (this._mf || 0) + 1) % 3 === 0) this.drawMini(d);   // mini-carte : 20 Hz suffisent (le canevas 2D coûte du GPU)
    // ---- aides
    this.el.abs.className = 'chip' + (v.assist.abs ? (v.absActive ? ' warn' : ' on') : '');
    this.el.tcs.className = 'chip' + (v.assist.tcs ? (v.tcsActive ? ' warn' : ' on') : '');
    this.el.auto.className = 'chip' + (v.assist.automatic ? ' on' : ''); this.el.auto.textContent = v.assist.automatic ? 'AUTO' : 'MANU';
    this.el.cam.textContent = (d.camName || '').toUpperCase().slice(0, 9);
    const inside = d.camName === 'intérieur' && !!(d.cluster); if (inside !== this._inside) { this._inside = inside; document.getElementById('hud').classList.toggle('hud-int', inside); }
    // ---- chronos
    if (race) this.updateRace(race);
    if (this.showTelem) this.updateTelem(v);
    this.el.wrong.classList.toggle('hidden', !d.wrongWay);
  }

  updateRace(r) {
    const e = this.el;
    e.lap.innerHTML = r.mode === 'free' ? '' : (r.mode === 'time' ? `Tour <b>${Math.max(1, r.player.lapsDone + 1)}</b>` : `Tour <b>${Math.min(r.laps, Math.max(1, r.player.lapsDone + 1))}</b> / ${r.laps}`);
    if (r.mode === 'race') e.pos.innerHTML = `${r.player.pos}<small>/${r.racers.length}</small>`;
    e.tNow.textContent = fmtTime(r.player.curLap);
    e.tLast.textContent = fmtTime(r.player.lastLap);
    e.tBest.textContent = fmtTime(r.player.bestLap);
    if (r.player.invalid && r.mode === 'time') { e.tDelta.textContent = 'INVALIDE'; e.tDelta.style.fontSize = '13px'; e.tDelta.className = 'delta pos'; }
    else if (r.player.delta != null) { e.tDelta.textContent = (r.player.delta >= 0 ? '+' : '−') + Math.abs(r.player.delta).toFixed(2); e.tDelta.className = 'delta ' + (r.player.delta >= 0 ? 'pos' : 'neg'); }
    else { e.tDelta.textContent = '—'; e.tDelta.className = 'delta'; }
    if (!(r.player.invalid && r.mode === 'time')) e.tDelta.style.fontSize = '';
  }

  drawGauge(v) {
    const g = this.gctx, W = 660, cx = W / 2, cy = W / 2, R = 285;
    g.clearRect(0, 0, W, W);
    const a0 = Math.PI * 0.78, a1 = Math.PI * 2.22, sweep = a1 - a0;
    const red = v.spec.engine.redline, max = Math.ceil(red / 1000) * 1000 + (v.spec.drivetrain.type === 'EV' ? 0 : 0);
    const f = clamp(v.rpm / max, 0, 1);
    // fond
    g.lineCap = 'butt';
    g.strokeStyle = 'rgba(10,12,16,.62)'; g.lineWidth = 56; g.beginPath(); g.arc(cx, cy, R - 6, a0, a1); g.stroke();
    // zone rouge
    const fr = red / max;
    g.strokeStyle = 'rgba(255,59,47,.35)'; g.lineWidth = 14; g.beginPath(); g.arc(cx, cy, R + 14, a0 + sweep * (fr * 0.92), a1); g.stroke();
    // graduations
    g.fillStyle = '#c9d0da'; g.font = '700 26px Orbitron'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const step = v.spec.drivetrain.type === 'EV' ? 2000 : 1000;
    for (let r = 0; r <= max; r += step) {
      const a = a0 + sweep * (r / max);
      g.strokeStyle = r >= red * 0.92 ? '#ff5547' : '#aab2bf'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 38), cy + Math.sin(a) * (R - 38)); g.lineTo(cx + Math.cos(a) * (R - 22), cy + Math.sin(a) * (R - 22)); g.stroke();
      g.fillStyle = r >= red * 0.92 ? '#ff7a6e' : '#c9d0da';
      g.fillText(String(r / 1000), cx + Math.cos(a) * (R - 62), cy + Math.sin(a) * (R - 62));
    }
    // aiguille de régime : arc plein dégradé
    const grad = g.createLinearGradient(cx - R, cy, cx + R, cy);
    grad.addColorStop(0, '#38d9ff'); grad.addColorStop(0.55, '#ffd23f'); grad.addColorStop(1, '#ff3b2f');
    g.strokeStyle = grad; g.lineWidth = 22; g.lineCap = 'round'; g.beginPath(); g.arc(cx, cy, R - 6, a0, a0 + sweep * f); g.stroke();
    // diodes de changement de rapport
    const shiftF = clamp((v.rpm - red * 0.86) / (red * 0.12), 0, 1);
    for (let i = 0; i < 7; i++) {
      const on = shiftF * 7 > i;
      const col = i < 3 ? '#4ade80' : i < 5 ? '#ffd23f' : '#ff3b2f';
      g.fillStyle = on ? col : 'rgba(255,255,255,.12)';
      g.beginPath(); g.arc(cx - 66 + i * 22, 38, 8, 0, 7); g.fill();
    }
    if (v.fuelCut && v.rpm > red * 0.97) { g.fillStyle = '#ff3b2f'; g.font = '800 30px Orbitron'; g.fillText('LIMITE', cx, 78); }
    // jauge d'accélérateur / frein
    g.lineCap = 'butt';
    g.strokeStyle = 'rgba(74,222,128,.9)'; g.lineWidth = 10; g.beginPath(); g.arc(cx, cy, R - 44, Math.PI * 1.02, Math.PI * 1.02 + 0.5 * v.input.throttle); g.stroke();
    g.strokeStyle = 'rgba(255,85,71,.95)'; g.beginPath(); g.arc(cx, cy, R - 44, Math.PI * 0.98, Math.PI * 0.98 - 0.5 * v.input.brake, true); g.stroke();
  }

  drawMini(d) {
    const g = this.mctx, W = 380;
    g.clearRect(0, 0, W, W);
    g.drawImage(this.miniBase, 0, 0);
    const dot = (x, z, col, r, ring) => { g.beginPath(); g.arc(x * this.mapScale + this.mapOx, z * this.mapScale + this.mapOz, r, 0, 7); g.fillStyle = col; g.fill(); if (ring) { g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke(); } };
    if (d.others) for (const o of d.others) dot(o.px, o.pz, o.color || '#9aa4b2', 8, false);
    if (d.ghost) dot(d.ghost.x, d.ghost.z, 'rgba(56,217,255,.8)', 8, false);
    const v = d.v;
    const x = v.px * this.mapScale + this.mapOx, y = v.pz * this.mapScale + this.mapOz;
    g.save(); g.translate(x, y); g.rotate(Math.atan2(v.r02, v.r22) * -1 + Math.PI);
    g.fillStyle = '#ff3b2f'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 13); g.lineTo(-9, -10); g.lineTo(0, -5); g.lineTo(9, -10); g.closePath(); g.fill(); g.stroke(); g.restore();
  }

  updateTelem(v) {
    const t = this.el.telem;
    const f = (x, n = 2) => x.toFixed(n);
    const W = v.wheels;
    t.innerHTML = `<div>G lat <b>${f(v.latG)}</b> · long <b>${f(v.lonG)}</b> · dérive <b>${f(v.slideAngle * 57.3, 0)}°</b></div>
<div>Régime <b>${v.rpm.toFixed(0)}</b> tr/min · couple <b>${v.Te.toFixed(0)}</b> N·m · boost <b>${f(v.boost)}</b></div>
<div>Charge pneus (N) <b>${W.map(w => w.Fz.toFixed(0)).join(' · ')}</b></div>
<div>Glissement <b>${W.map(w => f(w.sat, 1)).join(' · ')}</b></div>
<div class="pedals"><i class="t" style="height:${v.input.throttle * 100}%"></i><i class="br" style="height:${v.input.brake * 100}%"></i><i class="h" style="height:${v.input.handbrake * 100}%"></i></div>`;
  }
  toggleTelem() { this.showTelem = !this.showTelem; this.el.telem.classList.toggle('hidden', !this.showTelem); }
}
