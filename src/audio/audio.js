// Audio : moteur (AudioWorklet) pour la voiture du joueur + 2 IA proches, pneus, vent, impacts, klaxon, bips de départ.
import { clamp, lerp } from '../util.js';
import { SURF } from '../sim/vehicle.js';
import { CAM_MODES } from '../render/camera.js';

export class AudioSystem {
  constructor(settings) {
    this.S = settings; this.ctx = null; this.ok = false; this.muted = false; this.engines = [];
    this.hornOn = false; this.lastImpact = 0; this.lastPop = 0;
  }

  /** À appeler depuis un geste utilisateur (clic sur le menu). */
  async init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = ctx.createGain(); this.master.gain.value = this.S.volume;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      this.master.connect(comp); comp.connect(ctx.destination);
      if (ctx.audioWorklet) await ctx.audioWorklet.addModule(new URL('./engine-worklet.js', import.meta.url));
      else await this._loadFallback(ctx);
      // bruit blanc partagé
      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
      const mkNoise = () => { const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; s.start(0, Math.random()); return s; };
      // pneus (crissement)
      this.screech = { src: mkNoise(), bp: ctx.createBiquadFilter(), g: ctx.createGain() };
      this.screech.bp.type = 'bandpass'; this.screech.bp.frequency.value = 900; this.screech.bp.Q.value = 3.2; this.screech.g.gain.value = 0;
      this.screech.src.connect(this.screech.bp).connect(this.screech.g).connect(this.master);
      // roulement sur herbe / gravier
      this.rumble = { src: mkNoise(), lp: ctx.createBiquadFilter(), g: ctx.createGain() };
      this.rumble.lp.type = 'lowpass'; this.rumble.lp.frequency.value = 420; this.rumble.g.gain.value = 0;
      this.rumble.src.connect(this.rumble.lp).connect(this.rumble.g).connect(this.master);
      // vent
      this.wind = { src: mkNoise(), bp: ctx.createBiquadFilter(), g: ctx.createGain() };
      this.wind.bp.type = 'lowpass'; this.wind.bp.frequency.value = 700; this.wind.g.gain.value = 0;
      this.wind.src.connect(this.wind.bp).connect(this.wind.g).connect(this.master);
      // pluie
      this.rainN = { src: mkNoise(), hp: ctx.createBiquadFilter(), g: ctx.createGain() };
      this.rainN.hp.type = 'highpass'; this.rainN.hp.frequency.value = 1800; this.rainN.g.gain.value = 0;
      this.rainN.src.connect(this.rainN.hp).connect(this.rainN.g).connect(this.master);
      // klaxon
      this.horns = [415, 523].map(f => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = 0; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; o.connect(lp).connect(g).connect(this.master); o.start(); return g; });
      this.ok = true;
    } catch (e) { console.warn('Audio indisponible :', e); this.ok = false; }
  }

  /** Page ouverte en http par adresse IP (invité du réseau local) : le navigateur n'offre pas d'AudioWorklet.
   *  La même synthèse tourne alors sur le fil principal, pour la seule voiture du joueur. */
  async _loadFallback(ctx) {
    globalThis.sampleRate = ctx.sampleRate;
    globalThis.AudioWorkletProcessor = class {};
    globalThis.registerProcessor = (name, cls) => { this.Fallback = cls; };
    await import('./engine-worklet.js');
  }

  _mainThreadEngine(po) {
    const proc = new this.Fallback({ processorOptions: po });
    const param = (value) => ({ value, setTargetAtTime(v) { this.value = v; } });
    const p = { rpm: param(1000), load: param(0), boost: param(0) };
    const node = this.ctx.createScriptProcessor(1024, 0, 1);
    node.onaudioprocess = (e) => proc.process([], [[e.outputBuffer.getChannelData(0)]], { rpm: [p.rpm.value], load: [p.load.value], boost: [p.boost.value] });
    node.parameters = { get: (k) => p[k] };
    return node;
  }

  _makeEngine(spec) {
    const ctx = this.ctx;
    const s = spec.engine.sound || { layout: 'v8flat' };
    const kind = spec.drivetrain.type === 'EV' ? 'ev' : (s.layout === 'flat8' ? 'v8flat' : s.layout);
    const po = { kind, gain: kind === 'ev' ? 1.2 : 1, intake: s.intake, mech: s.mech, pops: s.pops, pipe: s.pipe, res: s.res, poles: s.poles };
    const node = this.Fallback ? this._mainThreadEngine(po) : new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: po });
    const g = ctx.createGain(); g.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 18000; lp.Q.value = 0.5;   // habitacle : étouffe le moteur
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    node.connect(g); g.connect(lp); if (pan) { lp.connect(pan); pan.connect(this.master); } else lp.connect(this.master);
    return { node, g, lp, pan, specId: spec.id, rpm: node.parameters.get('rpm'), load: node.parameters.get('load'), boost: node.parameters.get('boost'), id: null };
  }

  toggleMute() { this.muted = !this.muted; if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.S.volume, this.ctx.currentTime, 0.05); }
  setVolume(v) { this.S.volume = v; if (this.master && !this.muted) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  beep(go) {
    if (!this.ok) return;
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = go ? 1320 : 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (go ? 0.7 : 0.22));
    o.connect(g).connect(this.master); o.start(); o.stop(ctx.currentTime + 0.8);
  }
  horn(on) {
    if (!this.ok) return;
    this.hornUntil = performance.now() + 350;
  }
  _burst(freq, q, dur, vol, type = 'bandpass') {
    if (!this.ok) return;
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    s.connect(f).connect(g).connect(this.master); s.start(0, Math.random()); s.stop(ctx.currentTime + dur + 0.05);
  }
  impact(power) {
    if (!this.ok) return;
    const p = clamp(power / 14, 0.15, 1);
    this._burst(180 + 400 * (1 - p), 0.8, 0.35 + 0.4 * p, 0.9 * p, 'lowpass');
    this._burst(2500, 1.2, 0.12, 0.35 * p, 'bandpass');
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(95, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(38, ctx.currentTime + 0.35);
    g.gain.setValueAtTime(0.8 * p, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    o.connect(g).connect(this.master); o.start(); o.stop(ctx.currentTime + 0.45);
  }

  /** game : Game ; appelé chaque image en course. */
  update(dt, game) {
    if (!this.ok || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, t = ctx.currentTime;
    const pl = game.player; if (!pl) return;
    const v = pl.veh;
    const cam = game.camera.position;
    const slowTau = 0.05;
    // ---- moteurs : joueur + 2 IA les plus proches
    const cands = [{ r: pl, d: 0 }];
    const ais = game.racers.filter(r => !r.isPlayer).map(r => ({ r, d: Math.hypot(r.veh.px - cam.x, r.veh.pz - cam.z) })).sort((a, b) => a.d - b.d).slice(0, this.Fallback ? 0 : 2);
    cands.push(...ais);
    // allocation
    // un moteur par concurrent proche, construit avec SA fiche (le profil sonore est fixé à la création du nœud) ; on réaffecte
    // d'abord le moteur déjà lié au concurrent, puis un moteur libre de même voiture ; sinon on en crée un (les inutilisés sont coupés)
    const used = new Set(); const slot = [];
    for (const c of cands) {
      let e = this.engines.find((x) => x.racer === c.r && !used.has(x));
      if (!e) e = this.engines.find((x) => !used.has(x) && x.specId === c.r.veh.spec.id);
      if (!e) {
        if (this.engines.length >= 5) { const k = this.engines.findIndex((x) => !used.has(x)); const o = this.engines.splice(k, 1)[0]; o.node.onaudioprocess = null; try { o.node.disconnect(); o.g.disconnect(); o.lp.disconnect(); o.pan && o.pan.disconnect(); } catch (err) { /* déjà déconnecté */ } }
        e = this._makeEngine(c.r.veh.spec); this.engines.push(e);
      }
      e.racer = c.r; used.add(e); slot.push(e);
    }
    const pause = game.state === 'paused' || game.state === 'menu';
    cands.forEach((c, i) => {
      const e = slot[i], veh = c.r.veh;
      const rpm = veh.rpm, load = clamp(veh.thrEff * (veh.fuelCut ? 0.2 : 1) + (veh.speed > 3 && veh.input.throttle < 0.05 ? 0.0 : 0), 0, 1);
      e.rpm.setTargetAtTime(rpm, t, 0.03); e.load.setTargetAtTime(clamp(0.12 + 0.88 * veh.input.throttle * (veh.locked || veh.speed < 3 ? 1 : 0.9), 0, 1), t, 0.05); e.boost.setTargetAtTime(veh.boost, t, 0.1);
      let vol = (c.r.isPlayer ? 0.85 : 0.5 / (1 + c.d / 25)) * this.S.engineVol;
      if (pause) vol *= 0;
      // habitacle : le moteur est filtré par la cloison et les vitres (passe-bas), capot : à demi ; extérieur : intégral
      const view = CAM_MODES[game.cameraRig.mode];
      if (c.r.isPlayer) { e.lp.frequency.setTargetAtTime(view === 'intérieur' ? 1900 : view === 'capot' ? 5200 : 18000, t, 0.12); if (view === 'intérieur') vol *= 0.9; }
      e.g.gain.setTargetAtTime(vol, t, 0.08);
      if (e.pan && !c.r.isPlayer) { const dx = veh.px - cam.x, dz = veh.pz - cam.z; const fwd = game.camera.getWorldDirection(this._v || (this._v = new (game.camera.position.constructor)())); const side = (dx * -fwd.z + dz * fwd.x) / Math.max(c.d, 1); e.pan.pan.setTargetAtTime(clamp(side, -0.85, 0.85), t, 0.1); }
    });
    for (const e of this.engines) if (!used.has(e)) e.g.gain.setTargetAtTime(0, t, 0.05);
    // ---- pneus
    let sk = 0, rough = 0;
    for (const w of v.wheels) { if (w.contact) { sk = Math.max(sk, w.skid * (w.surf <= SURF.KERB ? 1 : 0.0)); if (w.surf >= SURF.GRASS) rough = Math.max(rough, 1); else if (w.surf === SURF.KERB) rough = Math.max(rough, 0.6); } }
    const sp = v.speed;
    this.screech.g.gain.setTargetAtTime(clamp(sk, 0, 1) * 0.42 * (pause ? 0 : 1), t, 0.04);
    this.screech.bp.frequency.setTargetAtTime(700 + sp * 9 + sk * 350, t, 0.05);
    this.rumble.g.gain.setTargetAtTime(rough * clamp(sp / 40, 0, 1) * 0.45 * (pause ? 0 : 1), t, 0.08);
    this.rumble.lp.frequency.setTargetAtTime(220 + sp * 6, t, 0.1);
    this.wind.g.gain.setTargetAtTime(clamp((sp / 90) ** 2, 0, 1) * (CAM_MODES[game.cameraRig.mode] === 'intérieur' ? 0.3 : 0.5) * (pause ? 0 : 1), t, 0.1);
    this.wind.bp.frequency.setTargetAtTime(500 + sp * 7, t, 0.1);
    const rain = game.atmosphere.weather.rain;
    this.rainN.g.gain.setTargetAtTime(rain * 0.12 * (pause ? 0 : 1), t, 0.3);
    // ---- impact
    if (v.lastImpact > 2.2 && v.lastImpact > this.lastImpact + 0.5) { this.impact(v.lastImpact); game.input.rumble(clamp(v.lastImpact / 12, 0.2, 1), 0.6, 160); }
    this.lastImpact = v.lastImpact;
    // ---- soupape de décharge du turbo (« pssh ») au lever de pied, claquement de rapport à la montée de vitesse
    const spec = v.spec, turbo = !!spec.engine.turbo;
    if (turbo && !pause && this._thr > 0.55 && v.input.throttle < 0.25 && v.boost > 0.35 && performance.now() - (this.lastBov || 0) > 500) {
      this.lastBov = performance.now(); const k = clamp(v.boost, 0.3, 1);
      this._burst(3800, 0.7, 0.28 + 0.2 * k, 0.16 * k, 'highpass'); this._burst(1400, 1.5, 0.12, 0.06 * k, 'bandpass');
    }
    this._thr = v.input.throttle;
    if (!pause && v.gear > (this._gear || 0) && this._gear > 0 && v.speed > 4) { this._burst(1800, 1.2, 0.05, 0.07 * (0.4 + 0.6 * v.input.throttle), 'bandpass'); }
    this._gear = v.gear;
    // vibrations de la manette selon le glissement et l'accélération
    if (game.input.padActive) game.input.rumble(clamp(sk * 0.5, 0, 0.7), clamp(rough * 0.3 + (v.rpm > v.spec.engine.redline * 0.95 ? 0.4 : 0), 0, 0.6), 60);
    // klaxon
    const hornOn = this.hornUntil && performance.now() < this.hornUntil || game.input.down('KeyH');
    for (const g of this.horns) g.gain.setTargetAtTime(hornOn && !pause ? 0.12 : 0, t, 0.02);
  }
}
