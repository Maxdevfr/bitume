// Synthèse du son moteur dans un AudioWorklet : impulsions de combustion (selon l'ordre d'allumage) excitant des résonateurs
// d'échappement + bruit d'admission + sifflement de turbo / bruit de réducteur (électrique).
class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 1000, minValue: 0, maxValue: 30000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'boost', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.kind = o.kind || 'v8flat';
    const patterns = {
      v8flat: [0, 1, 2, 3, 4, 5, 6, 7].map(i => i / 8),
      v8cross: [0, 90, 270, 360, 450, 540, 630, 720 - 90].map(a => (a % 720) / 720),
      i4: [0, 1, 2, 3].map(i => i / 4),
      i6: [0, 1, 2, 3, 4, 5].map(i => i / 6),
      v10: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => i / 10),
      v12: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => i / 12),
      flat6: [0, 120, 240, 360, 480, 600].map(a => a / 720),
      i3: [0, 1, 2].map(i => i / 3),
      v6: [0, 120, 240, 360, 480, 600].map(a => (a + (a % 240 ? 30 : 0)) / 720),
      rotary: [0, 0.25, 0.5, 0.75],
      ev: [],
    };
    this.fire = patterns[this.kind] || patterns.v8flat;
    this.ev = this.kind === 'ev';
    this.phase = 0;     // cycle moteur (0..1 = 720°)
    this.prev = 0;
    this.rn = 12345;
    // résonateurs d'échappement : [fréquence, bande passante, gain]
    const res = o.res || (this.kind === 'v8cross' ? [[95, 40, 1.0], [210, 70, 0.8], [430, 120, 0.55], [900, 260, 0.35]] : [[140, 55, 0.9], [340, 110, 0.8], [760, 220, 0.6], [1500, 480, 0.4], [2900, 900, 0.25]]);
    this.res = res.map(([f, bw, g]) => ({ f, bw, a1: 0, a2: 0, g, y1: 0, y2: 0 }));
    this._setRes(1);
    this.lp = 0; this.lp2 = 0; this.noiseLp = 0; this.turbo = 0; this.whine = 0; this.dc = 0; this.env = 0;
    this.gainTrim = o.gain || 1;
    this.jitter = 0;
    // profil sonore de la voiture
    this.poles = o.poles ?? 10;           // moteur électrique : harmonique de base du sifflement (paires de pôles × réducteur)
    this.intake = o.intake ?? 1;          // rugissement d'admission
    this.mech = o.mech ?? 0.6;            // bruit mécanique (distribution) à chaque allumage
    this.pops = o.pops ?? 0.4;            // pétarades au lever de pied
    // « tuyau » d'échappement : ligne à retard avec réaction (ajoute une résonance tubulaire métallique)
    const pd = o.pipe || [0.0025, 0.3];
    this.pipeLen = Math.max(8, Math.round(sampleRate * pd[0])); this.pipeFb = pd[1];
    this.pipeBuf = new Float32Array(4096); this.pipeW = 0;
    this.tick = 0; this.crack = 0; this.lastLoad = 0; this.bumpEnv = 0;
  }
  /** Les résonances de l'échappement montent un peu avec le régime (température / débit des gaz). */
  _setRes(k) {
    for (const r of this.res) {
      const f = Math.min(r.f * k, sampleRate * 0.45), bw = r.bw * (0.8 + 0.4 * k);
      const rr = Math.exp(-Math.PI * bw / sampleRate), th = 2 * Math.PI * f / sampleRate;
      r.a1 = 2 * rr * Math.cos(th); r.a2 = -rr * rr;
    }
  }
  rand() { this.rn = (Math.imul(this.rn, 1664525) + 1013904223) | 0; return (this.rn >>> 0) / 4294967296 * 2 - 1; }

  process(inputs, outputs, params) {
    const out = outputs[0][0];
    const rpm = params.rpm[0], load = params.load[0], boost = params.boost[0];
    const n = out.length, sr = sampleRate;
    const cyc = rpm / 120;               // cycles de 720° par seconde
    const fireHz = cyc * this.fire.length;
    // fréquence de coupure de l'admission/échappement croît avec le régime et la charge
    const lpA = Math.min(0.95, (900 + rpm * 0.9 + load * 2500) * 2 * Math.PI / sr);
    const noiseA = Math.min(0.9, (500 + rpm * 0.6) * 2 * Math.PI / sr);
    const level = (0.22 + 0.78 * load) * (0.75 + 0.7 * Math.min(rpm / 9000, 1.3));
    const overrun = Math.max(0, Math.min(1, (0.28 - load) / 0.28)) * Math.max(0, Math.min(1, (rpm - 2800) / 3500));
    this._setRes(0.8 + 0.6 * Math.min(rpm / 9000, 1.3));
    for (let i = 0; i < n; i++) {
      let x = 0;
      if (this.ev) {
        // moteur électrique : sifflements harmoniques liés au régime (réducteur + onduleur)
        const f = rpm / 60 * this.poles;
        this.whine += 2 * Math.PI * f / sr; if (this.whine > 6.2832) this.whine -= 6.2832;
        const w2 = this.whine * 2.0, w3 = this.whine * 3.0;
        x = (Math.sin(this.whine) * 0.35 + Math.sin(w2) * 0.2 + Math.sin(w3) * 0.12) * (0.15 + 0.85 * load) * Math.min(1, rpm / 2500);
        x += Math.sin(this.whine * 6.0) * 0.05 * load;
        this.noiseLp += (this.rand() - this.noiseLp) * 0.12;
        x += this.noiseLp * 0.06 * (0.3 + load);
      } else {
        this.phase += cyc / sr;
        if (this.phase >= 1) this.phase -= 1;
        // détection des franchissements d'angle de combustion
        const p0 = this.prev, p1 = this.phase;
        for (let k = 0; k < this.fire.length; k++) {
          const f = this.fire[k];
          const crossed = p1 >= p0 ? (f > p0 && f <= p1) : (f > p0 || f <= p1);
          if (crossed) {
            const amp = level * (1 + 0.12 * this.rand()) * (0.82 + 0.18 * Math.sin(k * 2.399));
            for (const r of this.res) r.y1 += amp * r.g * 0.022;
            this.env = Math.max(this.env, amp);
            this.tick = 1;
          }
        }
        this.prev = p1;
        for (const r of this.res) { const y = r.a1 * r.y1 + r.a2 * r.y2; r.y2 = r.y1; r.y1 = y; x += y; }
        // bruit d'admission / combustion
        this.noiseLp += (this.rand() - this.noiseLp) * noiseA;
        x += this.noiseLp * (0.1 + 0.55 * load) * (0.4 + Math.min(1, rpm / 7000)) * 0.12 * this.intake;
        // grave : fondamentale d'allumage (rondeur)
        x += Math.sin(2 * Math.PI * this.phase * this.fire.length) * 0.06 * level;
        // bruit mécanique : claquement bref (filtré passe-haut par différenciation) à chaque allumage
        if (this.tick > 0.002) { x += (this.rand() * 0.5) * this.tick * 0.05 * this.mech; this.tick *= 0.92; }
        // pétarades : à haut régime sans charge, des impulsions aléatoires excitent l'échappement
        if (overrun > 0 && this.rand() * 0.5 + 0.5 < overrun * this.pops * 14 / sr) {
          for (const r of this.res) r.y1 += (0.5 + 0.7 * Math.abs(this.rand())) * r.g * 0.06;
          this.crack = 0.6 + 0.4 * Math.abs(this.rand());
        }
        if (this.crack > 0.003) { x += this.rand() * this.crack * 0.2; this.crack *= 0.9985; }
        // sifflement du turbo
        if (boost > 0.02) { this.turbo += 2 * Math.PI * (2400 + boost * 5200) / sr; if (this.turbo > 6.2832) this.turbo -= 6.2832; x += (Math.sin(this.turbo) + 0.35 * Math.sin(this.turbo * 2.01)) * boost * 0.012 * (0.6 + 0.4 * load); }
      }
      if (!this.ev) {   // tuyau d'échappement
        const w = this.pipeW, rI = (w - this.pipeLen + 4096) & 4095;
        const yy = x + this.pipeBuf[rI] * this.pipeFb;
        this.pipeBuf[w] = yy; this.pipeW = (w + 1) & 4095; x = yy * (1 - this.pipeFb * 0.4);
      }
      // filtre passe-bas + saturation douce (chaleur)
      this.lp += (x - this.lp) * lpA;
      this.lp2 += (this.lp - this.lp2) * Math.min(0.98, lpA * 1.2);
      let y = Math.tanh(this.lp2 * 1.8 * this.gainTrim);
      // retire la composante continue
      this.dc += (y - this.dc) * 0.002; y -= this.dc;
      let v = y * 0.75; const av = Math.abs(v);
      if (av > 0.8) v = Math.sign(v) * (0.8 + 0.2 * Math.tanh((av - 0.8) / 0.2));   // genou doux : jamais d'écrêtage dur
      out[i] = v;
    }
    return true;
  }
}
registerProcessor('engine', EngineProcessor);
