// Écart au meilleur tour : à partir de l'enregistrement du fantôme (x,y,z,quaternion à 20 Hz), calcule le temps mis pour atteindre
// chaque abscisse du circuit (pas de 10 m), mesuré depuis le passage de la ligne. Logique pure (testée sans navigateur).
export const SPLIT_STEP = 10;

/** ghost : tableau plat 7 valeurs par échantillon (x, y, z, qx, qy, qz, qw), pas de 0,05 s. Renvoie Float32Array(bins+1) ou null. */
export function buildSplits(track, ghost, dtSample = 0.05) {
  const n = ghost ? Math.floor(ghost.length / 7) : 0;
  if (n < 20) return null;
  const L = track.length, bins = Math.ceil(L / SPLIT_STEP), q = {};
  const out = new Float32Array(bins + 1).fill(NaN);
  let total = null, prevS = 0, tCross = null, next = 0, startK = 0;
  for (let k = 0; k < n; k++) {
    if (!track.nearest(ghost[k * 7], ghost[k * 7 + 2], q, 150)) continue;
    const s = q.s;
    if (total === null) total = s > L / 2 ? s - L : s;          // départ sur la grille, derrière la ligne
    else { let d = s - prevS; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; if (Math.abs(d) < 40) total += d; }
    prevS = s;
    if (total < 0) continue;
    if (tCross === null) { tCross = k * dtSample; startK = k; }
    while (next <= bins && total >= next * SPLIT_STEP) { out[next] = k * dtSample - tCross; next++; }
    if (next > bins) break;
  }
  if (tCross === null || total < L - 10) return null;           // tour incomplet (le dernier échantillon peut s'arrêter quelques mètres avant la ligne)
  out.startIndex = startK;                                       // 1er échantillon après la ligne (le départ de la grille est avant)
  out[bins] = Number.isNaN(out[bins]) ? out[bins - 1] : out[bins];
  for (let i = 1; i <= bins; i++) if (Number.isNaN(out[i])) out[i] = out[i - 1];
  return out;
}

/** Temps du fantôme à l'abscisse s (0 ≤ s < L), interpolé. */
export function splitAt(splits, s) {
  const x = s / SPLIT_STEP, i = Math.min(splits.length - 2, Math.max(0, Math.floor(x))), f = Math.min(1, Math.max(0, x - i));
  return splits[i] + (splits[i + 1] - splits[i]) * f;
}
