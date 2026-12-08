// Relief : hauteur naturelle analytique (île avec plaine centrale, collines, montagnes au nord-est, mer),
// puis grille 5 m creusée/remblayée autour de la route. La grille sert au rendu ET à la physique
// (interpolation par triangles : mêmes triangles que le maillage affiché).
import { Noise, clamp, smoothstep, lerp } from '../util.js';
import { SURF } from './vehicle.js';

export const WORLD = { size: 4800, cell: 5, cx: -10, cz: -30 };
WORLD.n = Math.round(WORLD.size / WORLD.cell) + 1;
WORLD.x0 = -WORLD.size / 2; WORLD.z0 = -WORLD.size / 2;
export const SEA_LEVEL = 0;

/** Taille du monde : 4,8 km (île) par défaut, plus grande pour un circuit à relief réel. À régler avant de créer le Terrain. */
export function setWorldSize(size = 4800) {
  WORLD.size = size; WORLD.n = Math.round(size / WORLD.cell) + 1; WORLD.x0 = -size / 2; WORLD.z0 = -size / 2;
}
const cubic = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

export class Terrain {
  /** relief (facultatif) : grille d'altitudes réelles { size, step, n, h } qui remplace l'île calculée. */
  constructor(seed = 7, relief = null) {
    this.relief = relief;
    this.noise = new Noise(seed);
    this.noise2 = new Noise(seed + 101);
    this.N = WORLD.n;
    this.h = new Float32Array(this.N * this.N);
    this.surf = new Uint8Array(this.N * this.N);
    this.built = false;
    this._tmp = { h: 0 };
  }

  /** Hauteur naturelle (sans route) en un point monde. */
  natural(x, z) {
    const nz = this.noise, nz2 = this.noise2;
    if (this.relief) {   // altitudes mesurées (interpolation bicubique) + petites irrégularités
      const R = this.relief, m = R.n - 1;
      const gx = clamp((x + R.size / 2) / R.step, 0, m - 1e-6), gz = clamp((z + R.size / 2) / R.step, 0, m - 1e-6);
      const i = gx | 0, j = gz | 0, fx = gx - i, H = R.h;
      const row = (k) => { const o = clamp(k, 0, m) * R.n; return cubic(H[o + clamp(i - 1, 0, m)], H[o + i], H[o + i + 1], H[o + clamp(i + 2, 0, m)], fx); };
      return cubic(row(j - 1), row(j), row(j + 1), row(j + 2), gz - j) + 0.7 * nz.fbm(x / 70, z / 70, 3) + 0.18 * nz.fbm(x / 9, z / 9, 2);
    }
    const dx = x - WORLD.cx, dz = z - WORLD.cz;
    const r = Math.hypot(dx, dz);
    // contour de l'île : irrégulier, plus étendu vers le nord-est (montagnes), baie à l'ouest/sud
    const ang = Math.atan2(dz, dx);
    const coast = 2150 + 380 * nz2.fbm(Math.cos(ang) * 1.4 + 3, Math.sin(ang) * 1.4 - 2, 3) + 250 * Math.cos(ang - 0.7);
    const land = smoothstep(coast + 120, coast - 380, r);
    // collines douces + ondulations moyennes
    const amp = lerp(0.55, 1.0, smoothstep(250, 1100, r));
    const hills = 26 + 17 * nz.fbm(x / 240, z / 240, 4) + 30 * nz.fbm(x / 760 + 3.1, z / 760 - 1.7, 3);
    // montagnes : crêtes, plus fortes vers le nord-est
    const dirNE = (dx * 0.62 + dz * 0.78) / Math.max(r, 1);
    const mmask = smoothstep(650, 1750, r) * (0.35 + 0.65 * smoothstep(-0.5, 0.75, dirNE));
    const peak = mmask > 0 ? 430 * Math.pow(nz2.ridged(x / 1350 + 9, z / 1350 + 4, 4), 1.4) * mmask : 0;
    let mount = peak + 60 * mmask * nz.fbm(x / 420 + 5, z / 420 + 8, 3) + 26 * mmask * nz2.ridged(x / 95 + 2, z / 95 - 6, 3) * smoothstep(40, 220, peak);
    // érosion : ravines sinueuses et arêtes dentelées (coordonnées déformées), sans quoi les sommets font des pyramides lisses
    const eroded = smoothstep(55, 190, peak);
    if (eroded > 0) {
      const wx = x + 90 * nz.fbm(x / 310 + 12, z / 310, 2), wz = z + 90 * nz.fbm(x / 310, z / 310 + 27, 2);
      mount += eroded * (46 * (nz2.ridged(wx / 250 + 31, wz / 250 + 17, 3) - 0.55) + 17 * (nz.ridged(wx / 68 + 4, wz / 68 + 9, 3) - 0.5));
    }
    // petit relief haute fréquence (bosses, ravines)
    const detail = 1.6 * nz.fbm(x / 28, z / 28, 3) + 0.35 * nz.fbm(x / 7, z / 7, 2);
    const inland = 17 + Math.max(hills - 10, -9 + 4 * Math.tanh((hills - 10 + 9) / 4)) * amp + mount + detail * smoothstep(0, 5, hills);
    const seafloor = -38 + 10 * nz2.fbm(x / 400, z / 400, 2);
    return lerp(seafloor, inland, land);
  }

  /**
   * Construit la grille en incrustant la route. `roads` : [{ track, carve(x,z) → null | {h, d0} }] via world.carve
   * @param {(x:number,z:number)=>number} carveFn renvoie la hauteur finale (route + remblai) ou NaN si hors influence
   */
  async build(carveFn, onProgress) {
    const N = this.N, h = this.h, surf = this.surf;
    const x0 = WORLD.x0, z0 = WORLD.z0, c = WORLD.cell;
    for (let j = 0; j < N; j++) {
      const z = z0 + j * c;
      for (let i = 0; i < N; i++) {
        const x = x0 + i * c;
        const nat = this.natural(x, z);
        const f = carveFn(x, z, nat);
        h[j * N + i] = f === null ? nat : f;
      }
      if (onProgress && j % 24 === 0) { onProgress(j / N); await new Promise(r => setTimeout(r, 0)); }
    }
    // surfaces par sommet (même règle que le rendu)
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const hh = h[k];
        const hx = h[j * N + Math.min(i + 1, N - 1)] - h[j * N + Math.max(i - 1, 0)];
        const hz = h[Math.min(j + 1, N - 1) * N + i] - h[Math.max(j - 1, 0) * N + i];
        const slope = Math.hypot(hx, hz) / (2 * c);
        surf[k] = this.classify(hh, slope, x0 + i * c, z0 + j * c);
      }
    }
    this.built = true;
    if (onProgress) onProgress(1);
  }

  classify(h, slope, x, z) {
    if (h < -0.4) return SURF.WATER;
    if (h < 2.4 + 1.2 * this.noise.noise(x / 30, z / 30)) return SURF.SAND;
    if (slope > 0.62) return SURF.DIRT;       // roche
    if (slope > 0.38 && this.noise.noise(x / 13, z / 13) > 0.0) return SURF.DIRT;
    if (this.noise.noise(x / 55 + 40, z / 55) > 0.52 && slope > 0.15) return SURF.DIRT; // plaques de terre
    return SURF.GRASS;
  }

  /** Hauteur + normale par triangle ; remplit o.h, nx, ny, nz ; renvoie l'id de surface du sommet le plus proche. */
  sample(x, z, o) {
    const N = this.N, c = WORLD.cell;
    let gx = (x - WORLD.x0) / c, gz = (z - WORLD.z0) / c;
    if (gx < 0) gx = 0; else if (gx > N - 1.001) gx = N - 1.001;
    if (gz < 0) gz = 0; else if (gz > N - 1.001) gz = N - 1.001;
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j;
    const H = this.h, k = j * N + i;
    const h00 = H[k], h10 = H[k + 1], h01 = H[k + N], h11 = H[k + N + 1];
    let hh, ax, az;
    if (fx + fz <= 1) { hh = h00 + fx * (h10 - h00) + fz * (h01 - h00); ax = (h10 - h00) / c; az = (h01 - h00) / c; }
    else { hh = h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11); ax = (h11 - h01) / c; az = (h11 - h10) / c; }
    const l = 1 / Math.sqrt(ax * ax + 1 + az * az);
    o.h = hh; o.nx = -ax * l; o.ny = l; o.nz = -az * l;
    return this.surf[(fx > 0.5 ? k + 1 : k) + (fz > 0.5 ? N : 0)];
  }

  heightAt(x, z) { this.sample(x, z, this._tmp); return this._tmp.h; }
}

// propriétés de friction par surface : [adhérence, résistance au roulement supplémentaire]
export const SURF_PROPS = [
  [1.00, 0.000], // asphalte
  [0.93, 0.004], // kerb
  [0.60, 0.030], // herbe
  [0.72, 0.022], // terre / roche
  [0.52, 0.085], // sable
  [0.55, 0.050], // gravier
  [0.25, 0.300], // eau
];
