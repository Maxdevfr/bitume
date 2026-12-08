// Rendu du relief : tuiles de 320 m avec 4 niveaux de détail (pas 5/10/20/40 m) et jupes anti-fissures.
import * as THREE from 'three';
import { WORLD } from '../sim/terrain.js';
import { SURF } from '../sim/vehicle.js';
import { smoothstep, clamp } from '../util.js';

const TILE = 64;                  // cellules par tuile
const STEPS = [1, 2, 4, 8];
const SKIRT = 28;                 // profondeur des jupes (m)
const BLK = 5;                    // tuiles lointaines regroupées par blocs de 5×5 (1,6 km)

export class TerrainRenderer {
  constructor(world, material, scene, opts = {}) {
    this.world = world; this.T = world.terrain; this.material = material; this.scene = scene;
    this.nT = Math.ceil((WORLD.n - 1) / TILE);
    this.geoms = new Map(); this.active = new Map();
    this.ranges = opts.ranges || [650, 1500, 3200];
    this.group = new THREE.Group(); scene.add(this.group);
    this._g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
  }

  /** Poids de mélange (herbe, terre, roche, sable) pour un sommet de la grille. */
  _splat(i, j, out, k) {
    const T = this.T, N = WORLD.n, c = WORLD.cell;
    const H = T.h;
    const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, N - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, N - 1);
    const slope = Math.hypot(H[j * N + i1] - H[j * N + i0], H[j1 * N + i] - H[j0 * N + i]) / ((i1 - i0 + 0.0001) * c);
    const h = H[j * N + i];
    const x = WORLD.x0 + i * c, z = WORLD.z0 + j * c;
    const n = T.noise.noise(x / 22, z / 22);
    let grass = 1, dirt = 0, rock = 0, sand = 0;
    rock = smoothstep(0.42 + 0.08 * n, 0.78, slope);
    dirt = smoothstep(0.18, 0.40, slope) * (1 - rock) * (0.55 + 0.4 * n);
    // altitude : roche nue en haut
    rock = Math.max(rock, smoothstep(190, 330, h + 40 * n));
    // plage
    sand = smoothstep(4.2 + 1.2 * n, 1.2, h) * (1 - rock);
    // plaques de terre selon la classification physique
    if (T.surf[j * N + i] === SURF.DIRT && slope < 0.5) dirt = Math.max(dirt, 0.7);
    // abords de route : gravier / terre
    const g = this._g;
    this.world.ground(x, z, g);
    let gravel = 0;
    // usure du bord de chaussée : liseré de terre/gravillons juste après le dégagement
    const rq = this._rq || (this._rq = { i: 0, t: 0, u: 0, d: 0, tx: 0, tz: 1, s: 0 });
    if (this.world.track.nearest(x, z, rq, 40)) { const e = rq.d - this.world._roadParams(rq).d0; if (e > -0.5 && e < 6) dirt = Math.max(dirt, 0.65 * (1 - Math.max(e, 0) / 6)); }
    if (g.surf === SURF.GRAVEL) gravel = 1;
    else if (g.surf === SURF.ASPHALT || g.surf === SURF.KERB) { gravel = 0.0; }
    const keep = (1 - gravel);
    grass = Math.max(0, 1 - dirt - rock - sand) * keep;
    out[k] = Math.round(clamp(grass, 0, 1) * 255);
    out[k + 1] = Math.round(clamp(dirt * keep, 0, 1) * 255);
    out[k + 2] = Math.round(clamp(rock * keep, 0, 1) * 255);
    out[k + 3] = Math.round(clamp(sand * keep, 0, 1) * 255);
  }

  _build(ti, tj, lod) {
    const step = STEPS[lod], m = TILE / step + 1;
    const T = this.T, H = T.h, N = WORLD.n, c = WORLD.cell;
    const nv = m * m, nSkirt = 4 * m;
    const pos = new Float32Array((nv + nSkirt) * 3), nor = new Float32Array((nv + nSkirt) * 3);
    const splat = new Uint8Array((nv + nSkirt) * 4);
    const aoArr = new Uint8Array(nv + nSkirt);
    const gi0 = ti * TILE, gj0 = tj * TILE;
    let minY = 1e9, maxY = -1e9;
    for (let b = 0; b < m; b++) {
      for (let a = 0; a < m; a++) {
        const gi = Math.min(gi0 + a * step, N - 1), gj = Math.min(gj0 + b * step, N - 1);
        const k = b * m + a;
        const h = H[gj * N + gi];
        pos[k * 3] = WORLD.x0 + gi * c; pos[k * 3 + 1] = h; pos[k * 3 + 2] = WORLD.z0 + gj * c;
        const il = Math.max(gi - step, 0), ir = Math.min(gi + step, N - 1), jl = Math.max(gj - step, 0), jr = Math.min(gj + step, N - 1);
        const dx = (H[gj * N + ir] - H[gj * N + il]) / ((ir - il) * c), dz = (H[jr * N + gi] - H[jl * N + gi]) / ((jr - jl) * c);
        const l = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
        nor[k * 3] = -dx * l; nor[k * 3 + 1] = l; nor[k * 3 + 2] = -dz * l;
        this._splat(gi, gj, splat, k * 4);
        // occlusion ambiante « de cuvette » : sommet plus bas que la moyenne de ses voisins (à 3 cellules) → plus sombre
        const s3 = 3, avg = (H[gj * N + Math.min(gi + s3, N - 1)] + H[gj * N + Math.max(gi - s3, 0)] + H[Math.min(gj + s3, N - 1) * N + gi] + H[Math.max(gj - s3, 0) * N + gi]) / 4;
        aoArr[k] = Math.round(clamp(1 - clamp((avg - h) * 0.16, -0.12, 0.42), 0.4, 1.12) / 1.12 * 255);
        if (h < minY) minY = h; if (h > maxY) maxY = h;
      }
    }
    // jupes : on duplique les sommets de bord, abaissés
    let sk = nv;
    const edge = [];
    for (let a = 0; a < m; a++) edge.push(a);                       // bas (b = 0)
    for (let b = 1; b < m; b++) edge.push(b * m + m - 1);           // droite
    for (let a = m - 2; a >= 0; a--) edge.push((m - 1) * m + a);    // haut
    for (let b = m - 2; b >= 1; b--) edge.push(b * m);              // gauche
    const skirtIdx = [];
    for (const src of edge) {
      pos[sk * 3] = pos[src * 3]; pos[sk * 3 + 1] = pos[src * 3 + 1] - SKIRT; pos[sk * 3 + 2] = pos[src * 3 + 2];
      nor[sk * 3] = nor[src * 3]; nor[sk * 3 + 1] = nor[src * 3 + 1]; nor[sk * 3 + 2] = nor[src * 3 + 2];
      splat.copyWithin(sk * 4, src * 4, src * 4 + 4); aoArr[sk] = aoArr[src];
      skirtIdx.push(sk++);
    }
    const idx = new Uint32Array(((m - 1) * (m - 1) * 6) + edge.length * 12);
    let q = 0;
    for (let b = 0; b < m - 1; b++) for (let a = 0; a < m - 1; a++) {
      const A = b * m + a, B = A + 1, C = A + m, D = C + 1;
      idx[q++] = A; idx[q++] = C; idx[q++] = B;
      idx[q++] = B; idx[q++] = C; idx[q++] = D;
    }
    for (let e = 0; e < edge.length; e++) {
      const e2 = (e + 1) % edge.length;
      const t1 = edge[e], t2 = edge[e2], s1 = skirtIdx[e], s2 = skirtIdx[e2];
      // le sens dépend du côté ; on émet les deux orientations (matériau double face évité par duplication)
      idx[q++] = t1; idx[q++] = s1; idx[q++] = t2;
      idx[q++] = t2; idx[q++] = s1; idx[q++] = s2;
      idx[q++] = t1; idx[q++] = t2; idx[q++] = s1;
      idx[q++] = t2; idx[q++] = s2; idx[q++] = s1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4, true));
    g.setAttribute('aAO', new THREE.BufferAttribute(aoArr, 1, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const cx = WORLD.x0 + (gi0 + TILE / 2) * c, cz = WORLD.z0 + (gj0 + TILE / 2) * c;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, (minY + maxY) / 2 - SKIRT / 2, cz), Math.hypot(TILE * c / 2, (maxY - minY + SKIRT) / 2) + 2);
    return g;
  }

  /** Finesse d'une tuile lointaine : les sommets de montagne (silhouette sur le ciel) gardent des mailles de 10 m, le reste 20 m. */
  _farLod(ti, tj) {
    const H = this.T.h, N = WORLD.n;
    for (let b = 0; b <= TILE; b += 8) for (let a = 0; a <= TILE; a += 8) if (H[Math.min(tj * TILE + b, N - 1) * N + Math.min(ti * TILE + a, N - 1)] > 120) return 1;
    return 2;
  }

  _geom(ti, tj, lod) {
    const key = (ti * 64 + tj) * 4 + lod;
    let g = this.geoms.get(key);
    if (!g) { g = this._build(ti, tj, lod); this.geoms.set(key, g); }
    return g;
  }

  /** Blocs de BLK×BLK tuiles au LOD 2 : toutes les tuiles lointaines d'un bloc sont dessinées en un seul appel.
   *  Les sommets de toutes les tuiles du bloc sont préparés une fois ; seul l'index (tuiles lointaines) change. */
  _block(bi, bj) {
    const key = bi * 64 + bj;
    let b = this.blocks.get(key);
    if (b) return b;
    const tiles = [];
    for (let tj = bj * BLK; tj < Math.min((bj + 1) * BLK, this.nT); tj++) for (let ti = bi * BLK; ti < Math.min((bi + 1) * BLK, this.nT); ti++) tiles.push([ti, tj, this._geom(ti, tj, this._farLod(ti, tj))]);
    let nv = 0, ni = 0; for (const [, , g] of tiles) { nv += g.attributes.position.count; ni += g.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), spl = new Uint8Array(nv * 4), ao = new Uint8Array(nv), all = new Uint32Array(ni);
    const ranges = new Map(); let v0 = 0, i0 = 0;
    const sphere = new THREE.Box3();
    for (const [ti, tj, g] of tiles) {
      const n = g.attributes.position.count, idx = g.index.array;
      pos.set(g.attributes.position.array, v0 * 3); nor.set(g.attributes.normal.array, v0 * 3);
      spl.set(g.attributes.aSplat.array, v0 * 4); ao.set(g.attributes.aAO.array, v0);
      for (let k = 0; k < idx.length; k++) all[i0 + k] = idx[k] + v0;
      ranges.set(ti * 64 + tj, [i0, idx.length]);
      g.computeBoundingBox(); sphere.union(g.boundingBox);
      v0 += n; i0 += idx.length;
      const fl = this._farLod(ti, tj);
      if (fl === 2) this.geoms.delete((ti * 64 + tj) * 4 + fl);   // copiée dans le bloc : la géométrie de tuile n'est plus utile
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('aSplat', new THREE.BufferAttribute(spl, 4, true));
    geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1, true));
    const index = new THREE.BufferAttribute(new Uint32Array(ni), 1); index.setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(index); geo.setDrawRange(0, 0);
    geo.boundingSphere = sphere.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(geo, this.material); mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.visible = false;
    this.group.add(mesh);
    b = { mesh, geo, all, ranges, sig: '' };
    this.blocks.set(key, b);
    return b;
  }

  /** À appeler chaque image : LOD 0/1 en tuiles individuelles, au-delà les tuiles rejoignent le bloc fusionné de leur zone. */
  update(camPos, maxDist = 6000) {
    const c = WORLD.cell, R = this.ranges;
    if (!this.blocks) this.blocks = new Map();
    const far = new Map();   // bloc → liste des tuiles lointaines
    for (let tj = 0; tj < this.nT; tj++) {
      for (let ti = 0; ti < this.nT; ti++) {
        const cx = WORLD.x0 + (ti * TILE + TILE / 2) * c, cz = WORLD.z0 + (tj * TILE + TILE / 2) * c;
        const d = Math.hypot(cx - camPos.x, cz - camPos.z) - TILE * c * 0.5;
        const key = ti * 64 + tj;
        let want = d < R[0] ? 0 : d < R[1] ? 1 : 2;
        if (d > maxDist) want = -1;
        if (want === 2) { const bk = Math.floor(ti / BLK) * 64 + Math.floor(tj / BLK); if (!far.has(bk)) far.set(bk, []); far.get(bk).push(key); }
        const tileLod = want >= 2 ? -1 : want;   // tuile individuelle seulement pour les LOD 0 et 1
        const cur = this.active.get(key);
        if (cur && cur.lod === tileLod) continue;
        if (cur) { this.group.remove(cur.mesh); this.active.delete(key); }
        if (tileLod >= 0) {
          const mesh = new THREE.Mesh(this._geom(ti, tj, tileLod), this.material);
          mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
          this.group.add(mesh);
          this.active.set(key, { mesh, lod: tileLod });
        }
      }
    }
    // blocs : on ne réécrit l'index que si la liste des tuiles lointaines a changé
    const nB = Math.ceil(this.nT / BLK);
    for (let bj = 0; bj < nB; bj++) for (let bi = 0; bi < nB; bi++) {
      const bk = bi * 64 + bj, list = far.get(bk) || [];
      if (!list.length && !this.blocks.has(bk)) continue;
      const b = this._block(bi, bj), sig = list.join(',');
      if (sig === b.sig) continue;
      b.sig = sig;
      const dst = b.geo.index.array; let n = 0;
      for (const key of list) { const [s, len] = b.ranges.get(key); dst.set(b.all.subarray(s, s + len), n); n += len; }
      b.geo.index.needsUpdate = true; b.geo.setDrawRange(0, n);
      b.mesh.visible = n > 0;
    }
  }
}
