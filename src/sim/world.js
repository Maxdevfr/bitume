// Le monde : relief + circuit + obstacles. Interface physique : ground() et queryStatic().
import { clamp, smoothstep, lerp, mulberry32, hash2, wrapAngle } from '../util.js';
import { Track } from './track.js';
import { Terrain, WORLD, SURF_PROPS, SEA_LEVEL, setWorldSize } from './terrain.js';
import { SURF } from './vehicle.js';
import { trackDef } from './tracks.js';

const KERB_W = 1.3, KERB_H = 0.055;
const TREE_CELL = 40;

export class World {
  constructor(def = trackDef()) {
    this.def = def;
    setWorldSize(def.relief?.size);
    this.terrain = new Terrain(def.seed ?? 7, def.relief);
    const [ox, oz] = def.offset || [0, 0];   // position du circuit dans l'île
    this.track = new Track({ points: ox || oz ? def.points.map((p) => [p[0] + ox, p[1] + oz]) : def.points, width: def.width, walls: def.walls, wide: def.wide });
    // emplacements du décor hors piste (campings, grande roue) : position tirée de l'abscisse s et de l'écart latéral u
    this.sites = (def.sites || []).map((o) => {
      const c = this.track.at(o.s), n = this.track.nrm(Math.floor(o.s / this.track.ds) % this.track.n);
      return { ...o, x: c[0] + n[0] * o.u, z: c[1] + n[1] * o.u, heading: c[3] };
    });
    this.q = { i: 0, t: 0, u: 0, d: 0, tx: 0, tz: 1, s: 0 };
    this._g = { h: 0, nx: 0, ny: 1, nz: 0 };
    this.treeCache = new Map();
    this.colliders = new Map();   // obstacles ajoutés par le décor (lampadaires, piliers…), par cellule de 40 m
    this.built = false;
    this.weather = { wet: 0 };
  }

  static async create(onProgress, def) {
    const w = new World(def);
    await w.build(onProgress);
    return w;
  }

  async build(onProgress) {
    const tr = this.track, T = this.terrain;
    // la route suit le relief naturel lissé (jamais sous le niveau de la mer)
    tr.setElevation((x, z) => Math.max(T.natural(x, z), 5), { sigma: 80, maxGrade: 0.08, passes: 3, ...(this.def.elev || {}) });
    this._pads = this._makePads();
    await T.build((x, z, nat) => this._level(x, z, this.carve(x, z, nat), nat), onProgress);
    this.built = true;
  }

  // ---- plateformes sous les tribunes et les stands : terrain nivelé à la hauteur de la route ------------------------------
  _makePads() {
    const tr = this.track;
    const pad = (s, side, off, halfLen, across0, across1, margin) => {
      const sw = ((s % tr.length) + tr.length) % tr.length, i = Math.floor(sw / tr.ds) % tr.n, c = tr.at(sw);
      const wall = side > 0 ? tr.wallL[i] : tr.wallR[i], w = wall < 1e8 ? wall : tr.halfW[i] + 11;
      const nl = tr.nrm(i), u = side * (w + off);
      return { x: c[0] + nl[0] * u, z: c[1] + nl[1] * u, y: c[2], tx: Math.sin(c[3]), tz: Math.cos(c[3]), nx: nl[0] * side, nz: nl[1] * side, halfLen, across0, across1, margin, keep: w - 1 };
    };
    const P = { s: 190, side: 1, off: 32, ...this.def.pit };
    return [pad(P.s, P.side, P.off, 94, -13, 11, 14), ...(this.def.stands || []).map(([s0, len]) => pad(s0 + len / 2, 1, 4, len / 2 + 3, -3, 17, 10))];
  }

  _level(x, z, carved, nat) {
    for (const p of this._pads) {
      const dx = x - p.x, dz = z - p.z;
      if (Math.abs(dx) + Math.abs(dz) > p.halfLen + 80) continue;
      const a = dx * p.tx + dz * p.tz, b = dx * p.nx + dz * p.nz;
      const out = Math.hypot(Math.max(Math.abs(a) - p.halfLen, 0), Math.max(p.across0 - b, b - p.across1, 0));
      if (out >= p.margin) continue;
      // jamais la route ni ses abords : le nivellement s'efface progressivement en s'en approchant
      const road = this.track.nearest(x, z, this.q, 40) ? smoothstep(p.keep - 1, p.keep + 7, this.q.d) : 1;
      if (road <= 0) continue;
      return lerp(carved ?? nat, p.y, (1 - smoothstep(0, p.margin, out)) * road);
    }
    return carved;
  }

  // ---- route : profil en travers ----------------------------------------------------------------------------------------
  /** Largeur du dégagement + kerb de chaque côté → d0 : limite de la zone plane de la route. */
  _roadParams(q) {
    const tr = this.track, i = q.i, t = q.t, i2 = i + 1 === tr.n ? 0 : i + 1;
    const left = q.u > 0;
    const hw = tr.halfW[i] + (tr.halfW[i2] - tr.halfW[i]) * t;
    const ro = left ? tr.runoffL[i] : tr.runoffR[i];
    return { hw, d0: hw + KERB_W + ro };
  }

  /** Hauteur finale de la grille en (x,z) (route + remblai), ou null hors influence. */
  carve(x, z, nat) {
    const tr = this.track, q = this.q;
    if (!tr.nearest(x, z, q, 40)) return null;
    const i = q.i, t = q.t, i2 = i + 1 === tr.n ? 0 : i + 1;
    const left = q.u > 0;
    const hw = tr.halfW[i] + (tr.halfW[i2] - tr.halfW[i]) * t;
    const d0 = hw + KERB_W + (left ? tr.runoffL[i] : tr.runoffR[i]);
    const yc = tr.y[i] + (tr.y[i2] - tr.y[i]) * t;
    const tb = Math.tan(tr.bank[i] + (tr.bank[i2] - tr.bank[i]) * t);
    const plane = yc + tb * clamp(q.u, -(d0 + 3), d0 + 3);
    if (q.d <= d0) return plane - 0.2;
    const delta = nat - plane;
    const bw = Math.min(10 + 2.5 * Math.abs(delta), 38 - d0);
    if (q.d >= d0 + bw) return null;
    const b = smoothstep(0, 1, (q.d - d0) / bw);
    return lerp(plane, nat, b);
  }

  // ---- interface physique ----------------------------------------------------------------------------------------------
  /** Sol en (x,z) : o.h, nx, ny, nz, grip, rr, surf */
  ground(x, z, o) {
    const tr = this.track, q = this.q;
    if (tr.nearest(x, z, q, 40)) {
      const i = q.i, t = q.t, i2 = i + 1 === tr.n ? 0 : i + 1, u = q.u, d = q.d;
      const left = u > 0;
      const hw = tr.halfW[i] + (tr.halfW[i2] - tr.halfW[i]) * t;
      const d0 = hw + KERB_W + (left ? tr.runoffL[i] : tr.runoffR[i]);
      if (d <= d0) {
        const yc = tr.y[i] + (tr.y[i2] - tr.y[i]) * t;
        const bank = tr.bank[i] + (tr.bank[i2] - tr.bank[i]) * t;
        const tb = Math.tan(bank);
        let h = yc + tb * u;
        const side = left ? 1 : 2;
        let surf = SURF.ASPHALT;
        if (d > hw) {
          const dd = d - hw;
          if ((tr.kerb[i] & side) && dd <= KERB_W) {
            h += KERB_H * smoothstep(0, 0.35, dd) * (1 - smoothstep(0.95, KERB_W, dd));
            surf = SURF.KERB;
          } else if (tr.gravel[i] & side) surf = SURF.GRAVEL;
          else if (dd <= 3.2) surf = SURF.ASPHALT;
          else surf = SURF.GRASS;
        }
        const slope = tr.slope[i] + (tr.slope[i2] - tr.slope[i]) * t;
        const nlx = q.tz, nlz = -q.tx; // normale gauche
        const gx = slope * q.tx + tb * nlx, gz = slope * q.tz + tb * nlz;
        const l = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
        o.h = h; o.nx = -gx * l; o.ny = l; o.nz = -gz * l;
        const p = SURF_PROPS[surf];
        o.grip = p[0]; o.rr = p[1]; o.surf = surf;
        return;
      }
    }
    const s = this.terrain.sample(x, z, o);
    const p = SURF_PROPS[s];
    o.grip = p[0]; o.rr = p[1]; o.surf = s;
  }

  /** Obstacles statiques contre une sphère (cx,cy,cz,r) : out[4k..] = nx,ny,nz,profondeur ; renvoie le nombre de contacts. */
  queryStatic(cx, cy, cz, r, out) {
    let n = 0;
    const tr = this.track, q = this.q;
    if (tr.nearest(cx, cz, q, 40)) {
      const i = q.i, t = q.t, i2 = i + 1 === tr.n ? 0 : i + 1, u = q.u;
      const wl = tr.wallL[i] + (tr.wallL[i2] - tr.wallL[i]) * t;
      const wr = tr.wallR[i] + (tr.wallR[i2] - tr.wallR[i]) * t;
      const nlx = q.tz, nlz = -q.tx;
      const yc = tr.y[i] + (tr.y[i2] - tr.y[i]) * t;
      if (wl < 1e8 && u + r > wl) {
        const top = yc + Math.tan(tr.bank[i]) * wl + 1.05;
        if (cy < top + r * 0.6) { out[0] = -nlx; out[1] = 0; out[2] = -nlz; out[3] = u + r - wl; n = 1; }
      } else if (wr < 1e8 && -u + r > wr) {
        const top = yc - Math.tan(tr.bank[i]) * wr + 1.05;
        if (cy < top + r * 0.6) { out[0] = nlx; out[1] = 0; out[2] = nlz; out[3] = -u + r - wr; n = 1; }
      }
    }
    // arbres (troncs verticaux)
    const c0 = Math.floor((cx - r - 1) / TREE_CELL), c1 = Math.floor((cx + r + 1) / TREE_CELL);
    const d0 = Math.floor((cz - r - 1) / TREE_CELL), d1 = Math.floor((cz + r + 1) / TREE_CELL);
    for (let ci = c0; ci <= c1; ci++) for (let cj = d0; cj <= d1; cj++) {
      const extra = this.colliders.get(ci * 4099 + cj);
      const trees = extra ? this.treesInCell(ci, cj).concat(extra) : this.treesInCell(ci, cj);
      for (let k = 0; k < trees.length && n < 14; k++) {
        const tt = trees[k];
        const dx = cx - tt.x, dz = cz - tt.z;
        const rr = tt.r + r;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && cy < tt.y + 8) {
          const d = Math.sqrt(d2) || 1e-3;
          out[n * 4] = dx / d; out[n * 4 + 1] = 0; out[n * 4 + 2] = dz / d; out[n * 4 + 3] = rr - d; n++;
        }
      }
    }
    return n;
  }

  /** Obstacle vertical cylindrique (poteau, pilier) : x, z, rayon, hauteur au-dessus du sol. */
  addCollider(x, z, r, h = 8) {
    const key = Math.floor(x / TREE_CELL) * 4099 + Math.floor(z / TREE_CELL);
    let a = this.colliders.get(key); if (!a) { a = []; this.colliders.set(key, a); }
    this.terrain.sample(x, z, this._g);
    a.push({ x, z, y: this._g.h + h - 8, r });   // `y` : même convention que les arbres (test cy < y + 8)
  }

  /** Emplacement réservé au décor (tribunes, stands) : def.clearings = [[s0, s1, côté (+1 gauche, -1 droite), distance]]. */
  _cleared(x, z) {
    if (this.sites.some((o) => (x - o.x) ** 2 + (z - o.z) ** 2 < o.r * o.r)) return true;
    const tr = this.track;
    // les tribunes (côté gauche) dégagent leur emprise : mur, puis environ 25 m de gradins
    const P = { s: 190, side: 1, off: 32, ...this.def.pit }, pi = Math.floor(P.s / tr.ds) % tr.n, pw = P.side > 0 ? tr.wallL[pi] : tr.wallR[pi];
    const pitZone = [P.s - 90, P.s + 95, P.side, (pw < 1e8 ? pw : tr.halfW[pi] + 11) + P.off + 16];
    const zones = this._zones || (this._zones = [pitZone, ...(this.def.clearings || []), ...(this.def.stands || []).map(([s0, len]) => {
      const i = Math.floor((s0 + len / 2) / tr.ds) % tr.n;
      return [s0 - 8, s0 + len + 8, 1, (tr.wallL[i] < 1e8 ? tr.wallL[i] : tr.halfW[i] + 11) + 26];
    })]);
    if (!zones.length) return false;
    const q = this._cq || (this._cq = {});
    if (!tr.nearest(x, z, q, 70)) return false;
    return zones.some(([s0, s1, side, dist]) => q.s >= s0 && q.s <= s1 && q.u * side > 0 && q.d < dist);
  }

  // ---- arbres : placement déterministe par cellule, partagé rendu/physique ---------------------------------------------------
  treesInCell(ci, cj) {
    const key = ci * 4099 + cj;
    let arr = this.treeCache.get(key);
    if (arr) return arr;
    arr = []; arr.bushes = [];
    const T = this.terrain, tr = this.track;
    const x0 = ci * TREE_CELL, z0 = cj * TREE_CELL;
    if (Math.abs(x0) < WORLD.size / 2 - 40 && Math.abs(z0) < WORLD.size / 2 - 40) {
      const rnd = mulberry32(hash2(ci, cj, 77) * 4294967296);
      const nz = T.noise;
      const cxm = x0 + TREE_CELL / 2, czm = z0 + TREE_CELL / 2;
      // massifs forestiers : bruit basse fréquence, plus denses en altitude moyenne
      const f = nz.fbm(cxm / 330 + 20, czm / 330 - 5, 2);
      const F = this.def.forest || {}, bias = F.bias ?? 0.08, conifer = F.conifer ?? 0.35, clear = F.clear ?? 26;
      const density = f > -bias ? clamp((f + bias) * 2.4, 0, 1) * 0.0125 : 0; // arbres / m²
      const count = Math.round(density * TREE_CELL * TREE_CELL * (0.7 + 0.6 * rnd()));
      const tmp = { h: 0, nx: 0, ny: 1, nz: 0 };
      const q = {};
      for (let k = 0; k < count; k++) {
        const x = x0 + rnd() * TREE_CELL, z = z0 + rnd() * TREE_CELL;
        const sc = 0.75 + rnd() * 0.75, typeR = rnd();
        T.sample(x, z, tmp);
        if (tmp.h < 4 || tmp.h > 230 || tmp.ny < 0.86) continue;
        if (tr.nearest(x, z, q, 40) && q.d < clear) continue; // dégager la route
        if (this._cleared(x, z)) continue;
        arr.push({ x, z, y: tmp.h, s: sc, type: tmp.h > 110 || typeR < conifer ? 0 : 1, r: 0.32 * sc + 0.1, rot: rnd() * 6.28 });
      }
      // sous-bois : un buisson près d'un arbre sur deux (sans collision)
      for (const tt of arr) {
        if (rnd() < 0.55) {
          const a = rnd() * 6.28, d = 2.2 + rnd() * 5.5, bx = tt.x + Math.cos(a) * d, bz = tt.z + Math.sin(a) * d;
          T.sample(bx, bz, tmp);
          if (tmp.h > 3.5 && tmp.ny > 0.8 && !(tr.nearest(bx, bz, q, 40) && q.d < clear - 4) && !this._cleared(bx, bz)) arr.bushes.push({ x: bx, z: bz, y: tmp.h, s: 0.55 + rnd() * 0.9, rot: rnd() * 6.28 });
        }
      }
      // haies et buissons le long de la route (hors dégagement) : adoucit la transition route / prairie
      for (let k = 0; k < 7; k++) {
        const bx = x0 + rnd() * TREE_CELL, bz = z0 + rnd() * TREE_CELL, keep = rnd(), s = 0.6 + rnd() * 1.0, rot = rnd() * 6.28;
        if (keep < 0.75 && tr.nearest(bx, bz, q, 40) && q.d > 17 && q.d < 40 && !this._cleared(bx, bz)) {
          T.sample(bx, bz, tmp);
          if (tmp.h > 3.5 && tmp.ny > 0.8) arr.bushes.push({ x: bx, z: bz, y: tmp.h, s, rot });
        }
      }
    }
    this.treeCache.set(key, arr);
    return arr;
  }

  // ---- grille de départ / progression ---------------------------------------------------------------------------------------
  /** Position de la k-ième place sur la grille (0 = pole). Renvoie {x,z,heading,y}. */
  gridSlot(k) {
    const tr = this.track;
    const row = Math.floor(k / 2), col = k % 2;
    const s = tr.length - 12 - row * 9 - (col ? 4.5 : 0);
    const p = tr.at(s);
    const i = Math.floor(((s % tr.length + tr.length) % tr.length) / tr.ds) % tr.n;
    const nl = tr.nrm(i);
    const off = (col ? -1 : 1) * 3.4; // pole à gauche
    return { x: p[0] + nl[0] * off, z: p[1] + nl[1] * off, heading: p[3], s };
  }

  /** Abscisse curviligne + écart latéral d'une position (avec indice précédent pour rester sur la bonne portion). */
  progress(x, z, out) {
    const ok = this.track.nearest(x, z, this.q, 80);
    if (!ok) return false;
    out.s = this.q.s; out.u = this.q.u; out.d = this.q.d; out.i = this.q.i;
    return true;
  }
}
