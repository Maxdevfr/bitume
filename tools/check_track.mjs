// Contrôle d'un tracé : longueur, rayon minimal, écart minimal entre tronçons éloignés (en abscisse), emprise.
// Usage : node tools/check_track.mjs <fichier.json> [largeur]
import { readFileSync } from 'node:fs';
import { Track } from '../src/sim/track.js';
const f = process.argv[2] || 'src/sim/circuit_points.json', width = +(process.argv[3] || 14);
const tr = new Track({ points: JSON.parse(readFileSync(f, 'utf8')).points, width });
let kmax = 0, im = 0; for (let i = 0; i < tr.n; i++) if (Math.abs(tr.curv[i]) > kmax) { kmax = Math.abs(tr.curv[i]); im = i; }
// écart minimal entre points éloignés de plus de 150 m le long de la piste
let dmin = 1e9, pa = 0, pb = 0; const skip = Math.ceil(150 / tr.ds);
for (let i = 0; i < tr.n; i++) for (let j = i + skip; j < tr.n; j++) { if (tr.n - (j - i) < skip) continue; const d = Math.hypot(tr.x[i] - tr.x[j], tr.z[i] - tr.z[j]); if (d < dmin) { dmin = d; pa = i; pb = j; } }
// part du tracé en droite (|rayon| > 600 m) et virages serrés
let straight = 0, tight = 0; for (let i = 0; i < tr.n; i++) { const a = Math.abs(tr.curv[i]); if (a < 1 / 600) straight++; if (a > 1 / 60) tight++; }
console.log(`longueur ${tr.length.toFixed(0)} m, ${tr.n} échantillons, emprise x ${tr.bounds.x0.toFixed(0)}..${tr.bounds.x1.toFixed(0)} z ${tr.bounds.z0.toFixed(0)}..${tr.bounds.z1.toFixed(0)}`);
console.log(`rayon min ${(1 / kmax).toFixed(0)} m à s=${(im * tr.ds).toFixed(0)} ; écart min entre tronçons éloignés ${dmin.toFixed(0)} m (s=${(pa * tr.ds).toFixed(0)} / ${(pb * tr.ds).toFixed(0)})`);
console.log(`droites (R>600 m) ${(100 * straight / tr.n).toFixed(0)} %, virages serrés (R<60 m) ${(100 * tight / tr.n).toFixed(0)} %`);
