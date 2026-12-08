// Test hors-ligne du synthétiseur moteur : charge l'AudioWorklet avec des bouchons, balaye le régime pour chaque voiture
// et vérifie : aucune valeur NaN/infinie, crête ≤ 1, pas de composante continue, niveau (RMS) raisonnable. OUT=dossier → écrit un WAV par voiture.
import { writeFileSync, mkdirSync } from 'node:fs';
import { CARS } from '../src/sim/cars.js';
const SR = 48000;
let Proc = null;
globalThis.sampleRate = SR;
globalThis.AudioWorkletProcessor = class { constructor() {} };
globalThis.registerProcessor = (n, c) => { Proc = c; };
await import('../src/audio/engine-worklet.js');

let fail = 0;
const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
for (const [id, c] of Object.entries(CARS)) {
  const sd = c.engine.sound || { layout: 'v8flat' };
  const kind = c.drivetrain.type === 'EV' ? 'ev' : (sd.layout === 'flat8' ? 'v8flat' : sd.layout);
  const p = new Proc({ processorOptions: { kind, gain: kind === 'ev' ? 1.2 : 1, intake: sd.intake, mech: sd.mech, pops: sd.pops, pipe: sd.pipe, res: sd.res, poles: sd.poles } });
  const idle = c.engine.idle || 900, red = c.engine.redline || 8000;
  const T = 9, N = SR * T, buf = new Float32Array(N), o = [new Float32Array(128)];
  const params = { rpm: [0], load: [0], boost: [0] };
  let peak = 0, sum = 0, sq = 0, bad = 0;
  for (let b = 0; b < N / 128; b++) {
    const t = (b * 128) / SR;
    // 0-1 s ralenti, 1-6 s montée pied au plancher, 6-7 s plateau, 7-9 s lever de pied (pétarades)
    const f = t < 1 ? 0 : t < 6 ? (t - 1) / 5 : 1;
    params.rpm[0] = t < 7 ? idle + (red * 0.97 - idle) * f : red * 0.97 - (red * 0.97 - idle * 2) * Math.min(1, (t - 7) / 1.2);
    params.load[0] = t < 1 ? 0.12 : t < 7 ? 1 : 0.1;
    params.boost[0] = (c.engine.turbo && t >= 2 && t < 7) ? 0.9 : 0;
    p.process([], [o], params);
    for (let i = 0; i < 128; i++) { const v = o[0][i]; if (!Number.isFinite(v)) bad++; buf[b * 128 + i] = v; peak = Math.max(peak, Math.abs(v)); sum += v; sq += v * v; }
  }
  const rms = Math.sqrt(sq / N), dc = sum / N;
  const ok = bad === 0 && peak <= 1.0 && Math.abs(dc) < 0.02 && rms > 0.02 && rms < 0.6;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${id.padEnd(6)} ${kind.padEnd(7)} crête ${peak.toFixed(2)} rms ${rms.toFixed(3)} dc ${dc.toFixed(4)}${bad ? ' NaN×' + bad : ''}`);
  if (!ok) fail++;
  if (out) {
    const pcm = Buffer.alloc(44 + N * 2); pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 2, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
    pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(N * 2, 40);
    for (let i = 0; i < N; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32000), 44 + i * 2);
    writeFileSync(`${out}/${id}.wav`, pcm);
  }
}
if (fail) { console.log(`${fail} échec(s)`); process.exit(1); }
console.log('Tous les tests passent');
