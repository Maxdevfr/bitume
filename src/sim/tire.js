// Modèle de pneu : formule magique (Pacejka) normalisée + glissement combiné par ellipse de friction.
//
// Principe : les glissements longitudinal (kappa) et latéral (tan alpha) sont normalisés par leur valeur au
// pic d'adhérence, combinés en un seul glissement s = |(kx, ky)|, et la force totale suit une courbe
// F(s) qui culmine à s = 1 puis retombe vers l'adhérence de glissement (≈ 82 % du pic). La force est
// orientée le long du vecteur de glissement. Résultat : un seul modèle cohérent pour l'accélération,
// le freinage, la prise de virage, les dérapages et le survirage sous l'accélérateur.

const TABLE_N = 1024;
const TABLE_MAX = 12; // s max tabulé

function buildCurve(C, E) {
  const f = (x) => Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
  let best = 0, bx = 0;
  for (let i = 1; i <= 6000; i++) { const x = i * 0.002; const v = f(x); if (v > best) { best = v; bx = x; } }
  const t = new Float32Array(TABLE_N + 2);
  for (let i = 0; i <= TABLE_N + 1; i++) {
    const s = (i / TABLE_N) * TABLE_MAX;
    t[i] = f(bx * s) / best;
  }
  return t;
}

const curveCache = new Map();
function getCurve(C, E) {
  const k = C + '|' + E;
  let t = curveCache.get(k);
  if (!t) { t = buildCurve(C, E); curveCache.set(k, t); }
  return t;
}

export class Tire {
  /**
   * @param {object} p
   * @param {number} p.mu        adhérence max à la charge de référence (≈1.0 route, 1.3 semi-slick)
   * @param {number} p.fz0       charge de référence (N)
   * @param {number} p.loadSens  perte relative de mu quand la charge double (≈0.15)
   * @param {number} p.kappaPeak glissement longitudinal au pic (≈0.11)
   * @param {number} p.alphaPeak tan(angle de dérive) au pic (≈0.15 → 8.5°)
   * @param {number} p.muX,p.muY facteurs d'ellipse (longitudinal / latéral)
   * @param {number} p.C,p.E     forme de la courbe (C≈1.4, E≈0.2)
   */
  constructor(p = {}) {
    this.mu = p.mu ?? 1.15;
    this.fz0 = p.fz0 ?? 4000;
    this.loadSens = p.loadSens ?? 0.15;
    this.kappaPeak = p.kappaPeak ?? 0.11;
    this.alphaPeak = p.alphaPeak ?? 0.15;
    this.muX = p.muX ?? 1.0;
    this.muY = p.muY ?? 1.0;
    this.table = getCurve(p.C ?? 1.4, p.E ?? 0.2);
    // sorties (évite les allocations)
    this.fx = 0; this.fy = 0; this.sat = 0;
  }

  /** Courbe normalisée F(s)/Fpic. */
  curve(s) {
    if (s >= TABLE_MAX) return this.table[TABLE_N];
    const x = (s / TABLE_MAX) * TABLE_N;
    const i = x | 0;
    const f = x - i;
    return this.table[i] * (1 - f) + this.table[i + 1] * f;
  }

  /** Adhérence effective (coefficient) à la charge fz (N). */
  muAt(fz) {
    let m = this.mu * (1 - this.loadSens * (fz / this.fz0 - 1));
    const lo = 0.55 * this.mu, hi = 1.3 * this.mu;
    return m < lo ? lo : m > hi ? hi : m;
  }

  /**
   * Calcule la force exercée PAR LA ROUTE SUR LA VOITURE.
   * @param {number} kappa  glissement longitudinal (+ : la roue tourne plus vite que le sol)
   * @param {number} tanA   tan(angle de dérive) signé : vitesse latérale du point de contact / vitesse longitudinale
   * @param {number} fz     charge normale (N)
   * @param {number} grip   multiplicateur de surface (1 asphalte sec)
   * Résultat dans this.fx (avant, +), this.fy (vers la gauche, + : s'oppose au glissement latéral → signe inversé fait ailleurs)
   * Convention : fy est la force latérale vers la GAUCHE du pneu.
   */
  force(kappa, tanA, fz, grip) {
    const mu = this.muAt(fz) * grip;
    const sx = kappa / this.kappaPeak;
    const sy = tanA / this.alphaPeak;
    const s = Math.sqrt(sx * sx + sy * sy);
    if (s < 1e-9 || fz <= 0) { this.fx = 0; this.fy = 0; this.sat = 0; return; }
    const f = this.curve(s);
    const k = f / s;
    this.fx = k * sx * mu * this.muX * fz;
    // le sol pousse la voiture à l'opposé de la vitesse latérale du contact
    this.fy = -k * sy * mu * this.muY * fz;
    this.sat = s; // ≥1 : au-delà du pic (glisse)
  }
}
