// Circuit : spline fermée (Catmull-Rom) rééchantillonnée à pas constant. Tout en découle :
// maillage de route, relief, murs, chronométrage, ligne de course de l'IA, mini-carte.
//
// Repère monde : x = est, y = haut, z = nord. Tangente t = (tx, tz), normale GAUCHE n = (tz, -tx).
// Courbure signée κ > 0 pour un virage à gauche.
import { clamp, smoothstep, lerp, wrapAngle } from '../util.js';

const DS = 2.0; // pas d'échantillonnage (m)

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export class Track {
  /** @param {object} def { points:[[x,z]...] (fermé), width, wideZones? } */
  constructor(def) {
    this.def = def;
    const P = def.points, n = P.length;
    // 1) échantillonnage dense de la spline
    const dense = [];
    const SUB = 40;
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      for (let k = 0; k < SUB; k++) {
        const t = k / SUB;
        dense.push([catmullRom(p0[0], p1[0], p2[0], p3[0], t), catmullRom(p0[1], p1[1], p2[1], p3[1], t)]);
      }
    }
    // 2) rééchantillonnage à pas constant
    const m = dense.length;
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) {
      const a = dense[i], b = dense[(i + 1) % m];
      cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const total = cum[m];
    const N = Math.max(8, Math.round(total / DS));
    this.n = N; this.ds = total / N; this.length = total;
    const x = this.x = new Float64Array(N), z = this.z = new Float64Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const s = i * this.ds;
      while (j < m - 1 && cum[j + 1] < s) j++;
      const f = (s - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-9);
      const a = dense[j], b = dense[(j + 1) % m];
      x[i] = a[0] + (b[0] - a[0]) * f; z[i] = a[1] + (b[1] - a[1]) * f;
    }
    // 3) tangentes, normales, cap, courbure
    const tx = this.tx = new Float64Array(N), tz = this.tz = new Float64Array(N);
    const th = this.heading = new Float64Array(N), k = this.curv = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let dx = x[b] - x[a], dz = z[b] - z[a];
      const l = Math.hypot(dx, dz);
      tx[i] = dx / l; tz[i] = dz / l;
      th[i] = Math.atan2(tx[i], tz[i]);
    }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      k[i] = wrapAngle(th[b] - th[a]) / (2 * this.ds);
    }
    // lissage de la courbure
    const ks = new Float64Array(N);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < N; i++) ks[i] = (k[(i - 2 + N) % N] + 2 * k[(i - 1 + N) % N] + 3 * k[i] + 2 * k[(i + 1) % N] + k[(i + 2) % N]) / 9;
      k.set(ks);
    }
    // 4) largeur, relief (rempli plus tard par setElevation), dévers
    this.halfW = new Float64Array(N).fill(def.width / 2);
    if (def.wide) for (const [s0, s1, w] of def.wide) {
      for (let i = 0; i < N; i++) {
        const s = i * this.ds;
        const f = smoothstep(s0 - 40, s0 + 20, s) * (1 - smoothstep(s1 - 20, s1 + 40, s));
        this.halfW[i] = Math.max(this.halfW[i], lerp(def.width / 2, w / 2, f));
      }
    }
    this.y = new Float64Array(N);
    this.bank = new Float64Array(N);
    this.slope = new Float64Array(N); // dy/ds
    // 5) marqueurs : virages, kerbs, murs (calculés après le relief)
    this.kerb = new Uint8Array(N);       // bit0 : kerb côté gauche, bit1 : côté droit
    this.wallL = new Float32Array(N).fill(1e9); this.wallR = new Float32Array(N).fill(1e9);
    this.runoffL = new Float32Array(N).fill(8); this.runoffR = new Float32Array(N).fill(8);
    this.gravel = new Uint8Array(N);      // bit0 gauche, bit1 droite : bac à gravier
    this._buildHash();
    this.bounds = this._bounds();
  }

  _bounds() {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < this.n; i++) { x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]); z0 = Math.min(z0, this.z[i]); z1 = Math.max(z1, this.z[i]); }
    return { x0, x1, z0, z1 };
  }

  // ---- relief --------------------------------------------------------------------------------------------------
  /** Applique l'altitude de référence : lissage circulaire + limitation de pente, puis dévers. */
  setElevation(fn, opts = {}) {
    const N = this.n, y = this.y;
    for (let i = 0; i < N; i++) y[i] = fn(this.x[i], this.z[i]);
    const sigma = (opts.sigma ?? 45) / this.ds; // m → échantillons
    const R = Math.ceil(sigma * 3);
    const ker = []; let ks = 0;
    for (let d = -R; d <= R; d++) { const w = Math.exp(-0.5 * (d / sigma) ** 2); ker.push(w); ks += w; }
    const tmp = new Float64Array(N);
    for (let pass = 0; pass < (opts.passes ?? 3); pass++) {
      for (let i = 0; i < N; i++) {
        let a = 0;
        for (let d = -R; d <= R; d++) a += y[(i + d + N * 4) % N] * ker[d + R];
        tmp[i] = a / ks;
      }
      y.set(tmp);
    }
    // pente max
    const g = (opts.maxGrade ?? 0.085) * this.ds;
    for (let it = 0; it < 6; it++) {
      for (let i = 0; i < N * 2; i++) { const a = i % N, b = (i + 1) % N; const d = y[b] - y[a]; if (d > g) y[b] = y[a] + g; else if (d < -g) y[a] = y[b] + g; }
      for (let i = 0; i < N; i++) tmp[i] = (y[(i - 1 + N) % N] + 2 * y[i] + y[(i + 1) % N]) / 4;
      y.set(tmp);
    }
    for (let i = 0; i < N; i++) this.slope[i] = (y[(i + 1) % N] - y[(i - 1 + N) % N]) / (2 * this.ds);
    // dévers : inclinaison vers l'intérieur du virage
    const maxBank = opts.maxBank ?? 0.085;
    for (let i = 0; i < N; i++) this.bank[i] = clamp(-4.2 * this.curv[i], -maxBank, maxBank);
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < N; i++) tmp[i] = (this.bank[(i - 2 + N) % N] + this.bank[(i - 1 + N) % N] + this.bank[i] + this.bank[(i + 1) % N] + this.bank[(i + 2) % N]) / 5;
      this.bank.set(tmp);
    }
    this._markFeatures();
  }

  /** Kerbs aux virages, bacs à gravier à l'extérieur des virages serrés, murs sur les droites et à l'extérieur. */
  _markFeatures() {
    const N = this.n, k = this.curv;
    for (let i = 0; i < N; i++) {
      const kk = k[i];
      this.kerb[i] = 0; this.gravel[i] = 0;
      this.wallL[i] = 1e9; this.wallR[i] = 1e9;
      const a = Math.abs(kk);
      if (a > 1 / 170) {
        // virage à gauche (kk>0) : intérieur = gauche
        if (kk > 0) { this.kerb[i] |= 1; if (a > 1 / 70) this.gravel[i] |= 2; }
        else { this.kerb[i] |= 2; if (a > 1 / 70) this.gravel[i] |= 1; }
      }
    }
    // murs : extérieur des virages rapides + zones de la ligne droite (définies par def.walls: [[s0,s1,side]])
    const w = this.def.walls || [];
    for (const [s0, s1, side, dist] of w) {
      for (let i = 0; i < N; i++) {
        const s = i * this.ds;
        if (s >= s0 && s <= s1) {
          if (side & 1) this.wallL[i] = this.halfW[i] + (dist ?? 9);
          if (side & 2) this.wallR[i] = this.halfW[i] + (dist ?? 9);
        }
      }
    }
    // extérieur de tous les virages serrés : mur au bout du dégagement
    for (let i = 0; i < N; i++) {
      const kk = k[i];
      if (Math.abs(kk) > 1 / 90) {
        if (kk > 0) this.wallR[i] = Math.min(this.wallR[i], this.halfW[i] + 13);
        else this.wallL[i] = Math.min(this.wallL[i], this.halfW[i] + 13);
      }
    }
    // lisser les débuts/fins de murs (évite les plis visuels)
  }

  // ---- recherche du point le plus proche ---------------------------------------------------------------------------
  _buildHash() {
    const cs = 40;
    this.hcs = cs;
    this.hmap = new Map();
    for (let i = 0; i < this.n; i++) {
      const cx = Math.floor(this.x[i] / cs), cz = Math.floor(this.z[i] / cs);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const key = (cx + dx) * 73856093 ^ (cz + dz) * 19349663;
        let arr = this.hmap.get(key);
        if (!arr) { arr = []; this.hmap.set(key, arr); }
        if (arr.length === 0 || arr[arr.length - 1] !== i) arr.push(i);
      }
    }
  }

  /**
   * Point le plus proche de (px,pz) sur la ligne centrale.
   * @returns {boolean} trouvé (distance < maxDist) ; remplit out : i, t (0..1 vers i+1), u (distance latérale signée, + gauche), d (|u|), s (abscisse curviligne)
   */
  nearest(px, pz, out, maxDist = 60) {
    const cs = this.hcs;
    const key = Math.floor(px / cs) * 73856093 ^ Math.floor(pz / cs) * 19349663;
    const arr = this.hmap.get(key);
    if (!arr) return false;
    let best = 1e18, bi = -1, bt = 0;
    const N = this.n;
    for (let q = 0; q < arr.length; q++) {
      const i = arr[q], i2 = i + 1 === N ? 0 : i + 1;
      const ax = this.x[i], az = this.z[i];
      const dx = this.x[i2] - ax, dz = this.z[i2] - az;
      const l2 = dx * dx + dz * dz;
      let t = ((px - ax) * dx + (pz - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t - px, qz = az + dz * t - pz;
      const d2 = qx * qx + qz * qz;
      if (d2 < best) { best = d2; bi = i; bt = t; }
    }
    if (best > maxDist * maxDist) return false;
    const i = bi, i2 = i + 1 === N ? 0 : i + 1;
    // normale / tangente interpolées
    let tx = this.tx[i] + (this.tx[i2] - this.tx[i]) * bt, tz = this.tz[i] + (this.tz[i2] - this.tz[i]) * bt;
    const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
    const cx = this.x[i] + (this.x[i2] - this.x[i]) * bt, cz = this.z[i] + (this.z[i2] - this.z[i]) * bt;
    const u = (px - cx) * tz + (pz - cz) * -tx; // composante sur la normale gauche (tz, -tx)
    out.i = i; out.t = bt; out.u = u; out.d = Math.abs(u); out.tx = tx; out.tz = tz;
    out.s = (i + bt) * this.ds;
    return true;
  }

  /** Valeur interpolée d'un tableau à l'abscisse (i,t). */
  lerpArr(a, i, t) { const i2 = i + 1 === this.n ? 0 : i + 1; return a[i] + (a[i2] - a[i]) * t; }

  /** Point de la ligne centrale à l'abscisse s (m) → [x, z, y, cap]. */
  at(s, out = []) {
    const N = this.n;
    let f = (((s / this.ds) % N) + N) % N;
    const i = Math.floor(f), t = f - i, i2 = (i + 1) % N;
    out[0] = this.x[i] + (this.x[i2] - this.x[i]) * t;
    out[1] = this.z[i] + (this.z[i2] - this.z[i]) * t;
    out[2] = this.y[i] + (this.y[i2] - this.y[i]) * t;
    out[3] = this.heading[i] + wrapAngle(this.heading[i2] - this.heading[i]) * t;
    return out;
  }
  /** Normale gauche (nx, nz) à l'indice i. */
  nrm(i) { return [this.tz[i], -this.tx[i]]; }
}
