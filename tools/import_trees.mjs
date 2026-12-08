// Fabrique les arbres 3D légers du jeu à partir des scans Poly Haven (CC0), qui comptent des centaines de milliers de triangles :
//   - tronc et grosses branches : la vraie géométrie, simplifiée (~1 500 triangles) ;
//   - feuillage : quelques centaines de petites cartes croisées placées là où le scan a des feuilles, texturées avec
//     des rameaux « photographiés » sur ce même scan.
// Les images des arbres lointains (cases conifères et feuillus de foliage.png) sont rendues à partir de ces mêmes maillages,
// pour que le passage de l'un à l'autre ne se voie pas.
// Usage : SRC=<dossier des modèles gltf 1k, un sous-dossier par modèle> OUT=<dossier assets> node tools/import_trees.mjs
// Dépendances (non fournies avec le jeu) : @gltf-transform/core et /extensions, meshoptimizer, sharp.
import { NodeIO, Document } from '@gltf-transform/core';
import { KHRTextureTransform } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import path from 'node:path';

const SRC = path.resolve(process.env.SRC), OUT = path.resolve(process.env.OUT);
const LEAF = 256;   // taille d'un rameau dans l'atlas de feuilles (4 variantes par espèce)
const SPECIES = [
  { id: 'oak', model: 'island_tree_02', node: 'island_tree_02_LOD0', leaves: /leaves/, bark: /^island_tree_02$/, clusters: 430, size: 1.65, lum: 90, minPart: 0.16, wood: 1500 },
  { id: 'ash', model: 'tree_small_02', node: 'tree_small_02_LOD0', leaves: /leaves/, bark: /trunk/, clusters: 430, size: 1.65, lum: 90, minPart: 0.12, wood: 1500 },
  { id: 'fir', model: 'fir_sapling_medium', node: 'fir_sapling_medium_a_LOD0', leaves: /twigs/, bark: /branches$/, clusters: 430, size: 2.0, lum: 70, minPart: 0.05, wood: 900 },
  { id: 'pine', model: 'pine_sapling_small', node: 'pine_sapling_small_a', leaves: /twig/, bark: /bark/, clusters: 400, size: 2.0, lum: 78, minPart: 0.05, wood: 500 },
];
// cases de foliage.png rendues à partir des maillages : [case, espèce, angle, x, y, largeur, hauteur]
const CARDS = [
  ['coniferA', 'fir', 0, 0, 0, 384, 1024], ['coniferB', 'fir', 2.1, 384, 0, 384, 1024], ['coniferC', 'pine', 0.4, 768, 0, 384, 1024], ['coniferD', 'pine', 2.5, 1152, 0, 384, 1024],
  ['broadA', 'oak', 0, 0, 1024, 682, 768], ['broadB', 'ash', 0.3, 682, 1024, 682, 768], ['broadC', 'oak', 2.1, 1364, 1024, 682, 768],
];

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- petit rasteriseur orthographique (avec profondeur)
function frame(w, h) { return { w, h, rgba: new Uint8Array(w * h * 4), z: new Float32Array(w * h).fill(-1e9) }; }
/** p : 3 points [x, y, z] en pixels (z croissant vers l'œil) ; uv : 3 couples ; k : 3 facteurs de lumière. */
function raster(f, p, uv, tex, k, gain, alphaTest) {
  const [a, b, c] = p;
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(area) < 1e-9) return;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(f.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(f.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area;
    const w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
    const w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    const z = w0 * a[2] + w1 * b[2] + w2 * c[2], i = y * f.w + x;
    if (z <= f.z[i]) continue;
    const u = w0 * uv[0][0] + w1 * uv[1][0] + w2 * uv[2][0], v = w0 * uv[0][1] + w1 * uv[1][1] + w2 * uv[2][1];
    const tx = Math.min(tex.w - 1, Math.floor((u - Math.floor(u)) * tex.w)), ty = Math.min(tex.h - 1, Math.floor((v - Math.floor(v)) * tex.h));
    const t = (ty * tex.w + tx) * 4;
    if (alphaTest && tex.data[t + 3] < alphaTest) continue;
    const l = (w0 * k[0] + w1 * k[1] + w2 * k[2]) * gain;
    f.z[i] = z;
    f.rgba[i * 4] = Math.min(255, tex.data[t] * l); f.rgba[i * 4 + 1] = Math.min(255, tex.data[t + 1] * l); f.rgba[i * 4 + 2] = Math.min(255, tex.data[t + 2] * l); f.rgba[i * 4 + 3] = 255;
  }
}
/** Réduction ×2 (anticrénelage) puis couleur étalée sous les pixels transparents (sinon liseré sombre avec les mipmaps). */
function downsample(f) {
  const w = f.w / 2, h = f.h / 2, out = new Uint8Array(w * h * 4);
  let R = 0, G = 0, B = 0, N = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = ((y * 2 + dy) * f.w + x * 2 + dx) * 4; if (f.rgba[i + 3]) { r += f.rgba[i]; g += f.rgba[i + 1]; b += f.rgba[i + 2]; n++; } }
    const o = (y * w + x) * 4;
    if (n) { out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = n * 255 / 4; R += r / n; G += g / n; B += b / n; N++; }
  }
  for (let i = 0; i < out.length; i += 4) if (!out[i + 3]) { out[i] = R / N; out[i + 1] = G / N; out[i + 2] = B / N; }
  return { w, h, data: out };
}

// ---------------------------------------------------------------- lecture d'un scan
const io = new NodeIO().registerExtensions([KHRTextureTransform]);
async function image(texture, w, h) {
  const { data, info } = await sharp(Buffer.from(texture.getImage())).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}
async function load(sp) {
  const doc = await io.read(path.join(SRC, sp.model, `${sp.model}.gltf`));
  const node = doc.getRoot().listNodes().find((n) => n.getName() === sp.node);
  const M = node.getWorldMatrix();
  const parts = [];
  for (const prim of node.getMesh().listPrimitives()) {
    const name = prim.getMaterial().getName();
    const P = prim.getAttribute('POSITION'), U = prim.getAttribute('TEXCOORD_0'), I = prim.getIndices().getArray();
    const pos = new Float32Array(P.getCount() * 3), uv = new Float32Array(P.getCount() * 2), v = [], t = [];
    for (let i = 0; i < P.getCount(); i++) {
      P.getElement(i, v); U.getElement(i, t);
      pos[i * 3] = M[0] * v[0] + M[4] * v[1] + M[8] * v[2];
      pos[i * 3 + 1] = M[1] * v[0] + M[5] * v[1] + M[9] * v[2];
      pos[i * 3 + 2] = M[2] * v[0] + M[6] * v[1] + M[10] * v[2];
      const tr = prim.getMaterial().getBaseColorTextureInfo()?.getExtension('KHR_texture_transform');
      const o = tr ? tr.getOffset() : [0, 0], k = tr ? tr.getScale() : [1, 1], r = tr ? tr.getRotation() : 0;
      const U0 = t[0] * k[0], V0 = t[1] * k[1];
      uv[i * 2] = U0 * Math.cos(r) + V0 * Math.sin(r) + o[0]; uv[i * 2 + 1] = V0 * Math.cos(r) - U0 * Math.sin(r) + o[1];
    }
    parts.push({ name, pos, uv, idx: Uint32Array.from(I), leaf: sp.leaves.test(name), texture: prim.getMaterial().getBaseColorTexture() });
  }
  // normalisation : pied du tronc à l'origine, hauteur 1
  let y0 = 1e9, y1 = -1e9;
  for (const p of parts) for (let i = 1; i < p.pos.length; i += 3) { y0 = Math.min(y0, p.pos[i]); y1 = Math.max(y1, p.pos[i]); }
  const H = y1 - y0;
  let cx = 0, cz = 0, n = 0;
  for (const p of parts) if (!p.leaf) for (let i = 0; i < p.pos.length; i += 3) if (p.pos[i + 1] < y0 + 0.04 * H) { cx += p.pos[i]; cz += p.pos[i + 2]; n++; }
  cx /= n; cz /= n;
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] = (p.pos[i] - cx) / H; p.pos[i + 1] = (p.pos[i + 1] - y0) / H; p.pos[i + 2] = (p.pos[i + 2] - cz) / H; }
  return parts;
}

// ---------------------------------------------------------------- tronc et branches
function wood(parts, sp) {
  const pos = [], uv = [], map = new Map(), idx = [];
  for (const p of parts) {
    if (p.leaf) continue;
    const remap = new Int32Array(p.pos.length / 3);
    for (let i = 0; i < remap.length; i++) {
      const key = `${Math.round(p.pos[i * 3] * 4000)},${Math.round(p.pos[i * 3 + 1] * 4000)},${Math.round(p.pos[i * 3 + 2] * 4000)}`;
      let j = map.get(key);
      if (j === undefined) { j = pos.length / 3; map.set(key, j); pos.push(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]); uv.push(p.uv[i * 2], p.uv[i * 2 + 1]); }
      remap[i] = j;
    }
    for (const i of p.idx) idx.push(remap[i]);
  }
  // on retire les brindilles : composantes connexes plus petites que minPart (fraction de la hauteur)
  const parent = Int32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < idx.length; i += 3) { const a = find(idx[i]); parent[find(idx[i + 1])] = a; parent[find(idx[i + 2])] = a; }
  const box = new Map();
  for (let i = 0; i < pos.length / 3; i++) {
    const r = find(i); let b = box.get(r); if (!b) { b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; box.set(r, b); }
    for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], pos[i * 3 + k]); b[k + 3] = Math.max(b[k + 3], pos[i * 3 + k]); }
  }
  const big = idx.filter((_, i) => { const b = box.get(find(idx[i - (i % 3)])); return Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) > sp.minPart; });
  const P = Float32Array.from(pos);
  let out = Uint32Array.from(big);
  if (out.length > sp.wood * 3) [out] = MeshoptSimplifier.simplify(out, P, 3, sp.wood * 3, 0.02, ['Prune']);
  if (out.length > sp.wood * 4.5) [out] = MeshoptSimplifier.simplifySloppy(out, P, 3, null, sp.wood * 3, 0.05);
  return { pos: P, uv: Float32Array.from(uv), idx: out };
}

// ---------------------------------------------------------------- feuillage
async function foliage(parts, sp, row, atlas) {
  const tris = [];
  for (const p of parts) if (p.leaf) for (let i = 0; i < p.idx.length; i += 3) {
    const a = p.idx[i] * 3, b = p.idx[i + 1] * 3, c = p.idx[i + 2] * 3;
    const A = [p.pos[a], p.pos[a + 1], p.pos[a + 2]], B = [p.pos[b], p.pos[b + 1], p.pos[b + 2]], C = [p.pos[c], p.pos[c + 1], p.pos[c + 2]];
    const area = Math.hypot(...cross(sub(B, A), sub(C, A))) / 2;
    tris.push({ p, i, A, B, C, area, m: [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3] });
  }
  // découpage en cellules : la taille est ajustée pour obtenir le nombre de rameaux voulu
  const cells = (size) => {
    const map = new Map();
    for (const t of tris) {
      const key = `${Math.floor(t.m[0] / size)},${Math.floor(t.m[1] / size)},${Math.floor(t.m[2] / size)}`;
      let c = map.get(key); if (!c) { c = { area: 0, m: [0, 0, 0] }; map.set(key, c); }
      c.area += t.area; for (let k = 0; k < 3; k++) c.m[k] += t.m[k] * t.area;
    }
    const all = [...map.values()], mean = all.reduce((s, c) => s + c.area, 0) / all.length;
    return all.filter((c) => c.area > mean * 0.12).map((c) => ({ area: c.area, m: c.m.map((v) => v / c.area) }));
  };
  let lo = 0.01, hi = 0.4;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (cells(mid).length > sp.clusters) lo = mid; else hi = mid; }
  const size = hi, list = cells(size), total = list.reduce((s, c) => s + c.area, 0);
  const crown = [0, 1, 2].map((k) => list.reduce((s, c) => s + c.m[k] * c.area, 0) / total);
  const radius = [0, 1, 2].map((k) => Math.max(...list.map((c) => Math.abs(c.m[k] - crown[k]))));

  // 4 rameaux photographiés sur le scan, vus depuis l'extérieur de la couronne
  const textures = new Map();
  for (const t of tris) if (!textures.has(t.p)) textures.set(t.p, await image(t.p.texture, 512, 512));
  let sum = 0, count = 0;
  for (const t of textures.values()) for (let i = 0; i < t.data.length; i += 4 * 17) { const l = 0.21 * t.data[i] + 0.72 * t.data[i + 1] + 0.07 * t.data[i + 2]; if (l > 12) { sum += l; count++; } }
  const gain = sp.lum / (sum / count);
  const rich = [...list].sort((a, b) => b.area - a.area).slice(0, Math.ceil(list.length * 0.45));
  const rad = size * 1.05;
  for (let v = 0; v < 4; v++) {
    const seedC = rich[Math.floor((v + 0.5) / 4 * rich.length)];
    const n = norm([seedC.m[0] - crown[0], (seedC.m[1] - crown[1]) * 0.4, seedC.m[2] - crown[2]]);
    const right = norm(cross([0, 1, 0], n)), up = cross(n, right);
    const f = frame(LEAF * 2, LEAF * 2), s = f.w / (2 * rad);
    for (const t of tris) {
      const d = sub(t.m, seedC.m);
      if (Math.hypot(dot(d, right), dot(d, up)) > rad * (0.78 + 0.22 * rnd()) || Math.abs(dot(d, n)) > rad * 1.2) continue;
      const q = [t.A, t.B, t.C].map((P) => { const e = sub(P, seedC.m); return [f.w / 2 + dot(e, right) * s, f.h / 2 - dot(e, up) * s, dot(e, n)]; });
      const uv = [0, 1, 2].map((k) => { const i = t.p.idx[t.i + k] * 2; return [t.p.uv[i], t.p.uv[i + 1]]; });
      const lit = 0.42 + 0.75 * smooth(-0.8, 0.8, dot(d, n) / rad) + 0.38 * Math.abs(norm(cross(sub(t.B, t.A), sub(t.C, t.A)))[1]);   // contraste : les feuilles du fond restent sombres
      raster(f, q, uv, textures.get(t.p), [lit, lit, lit], gain, 0);
    }
    const d = downsample(f);
    for (let y = 0; y < LEAF; y++) atlas.data.set(d.data.subarray(y * LEAF * 4, (y + 1) * LEAF * 4), ((row * LEAF + y) * atlas.w + v * LEAF) * 4);
  }

  // deux cartes croisées par cellule, orientées vers l'extérieur avec une part de hasard
  const pos = [], nor = [], uv = [], col = [], idx = [];
  for (const c of list) {
    const out = [(c.m[0] - crown[0]) / radius[0], (c.m[1] - crown[1]) / radius[1], (c.m[2] - crown[2]) / radius[2]];
    const depth = Math.min(1, Math.hypot(...out));
    const shade = norm([out[0] * 1.6, c.m[1] - 0.42, out[2] * 1.6]);
    const nrm = norm([shade[0] * 0.72, 0.28 + shade[1] * 0.72, shade[2] * 0.72]);
    const light = (0.6 + 0.4 * smooth(0.25, 0.95, depth)) * (0.72 + 0.28 * smooth(0.02, 0.55, c.m[1])) * (0.78 + 0.4 * rnd());
    const n1 = norm([out[0] + (rnd() - 0.5) * 1.2, out[1] * 0.5 + (rnd() - 0.3) * 1.2, out[2] + (rnd() - 0.5) * 1.2]);
    const r1 = norm(cross([0, 1, 0.001], n1)), u1 = cross(n1, r1);
    const half = size * sp.size / 2 * (0.82 + 0.36 * rnd());
    const roll = (rnd() - 0.5) * 1.4, cr = Math.cos(roll), sr = Math.sin(roll);
    const a = [0, 1, 2].map((k) => r1[k] * cr + u1[k] * sr), b = [0, 1, 2].map((k) => u1[k] * cr - r1[k] * sr);
    for (const [ax, ay] of [[a, b], [n1, b]]) {
      const base = pos.length / 3, v = Math.floor(rnd() * 4);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        pos.push(...[0, 1, 2].map((k) => c.m[k] + (ax[k] * sx + ay[k] * sy) * half));
        nor.push(...nrm); col.push(light, light, light);
        uv.push((v + (sx + 1) / 2) / 4, (row + (1 - sy) / 2) / 4);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), col: Float32Array.from(col), idx: Uint32Array.from(idx) };
}

/** Normales lissées et ombrage (plus sombre au pied) du tronc, sommets inutiles retirés. */
function finishWood(w) {
  const map = new Map(), pos = [], uv = [], idx = [];
  for (const i of w.idx) {
    let j = map.get(i);
    if (j === undefined) { j = pos.length / 3; map.set(i, j); pos.push(w.pos[i * 3], w.pos[i * 3 + 1], w.pos[i * 3 + 2]); uv.push(w.uv[i * 2], w.uv[i * 2 + 1]); }
    idx.push(j);
  }
  const nor = new Float32Array(pos.length), col = new Float32Array(pos.length);
  const at = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let i = 0; i < idx.length; i += 3) { const n = cross(sub(at(idx[i + 1]), at(idx[i])), sub(at(idx[i + 2]), at(idx[i]))); for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) nor[idx[i + k] * 3 + c] += n[c]; }
  for (let i = 0; i < pos.length / 3; i++) { nor.set(norm([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]]), i * 3); const l = 0.72 + 0.28 * smooth(0.02, 0.5, pos[i * 3 + 1]); col.set([l, l, l], i * 3); }
  return { pos: Float32Array.from(pos), nor, uv: Float32Array.from(uv), col, idx: Uint32Array.from(idx) };
}

// ---------------------------------------------------------------- assemblage
await MeshoptSimplifier.ready;
const leafAtlas = { w: LEAF * 4, h: LEAF * 4, data: new Uint8Array(LEAF * LEAF * 16 * 4) };
const built = {};
for (let row = 0; row < SPECIES.length; row++) {
  const sp = SPECIES[row];
  const parts = await load(sp);
  const leaves = await foliage(parts, sp, row, leafAtlas);
  const trunk = finishWood(wood(parts, sp));
  const barkPart = parts.find((p) => sp.bark.test(p.name));
  const bark = await image(barkPart.texture, 256, 512);
  // demi-largeur : 99e centile (une brindille isolée ne doit pas élargir les cartes lointaines, coûteuses à remplir)
  const radii = [];
  for (const g of [leaves, trunk]) for (let i = 0; i < g.pos.length; i += 3) radii.push(Math.hypot(g.pos[i], g.pos[i + 2]));
  radii.sort((x, y) => x - y);
  const hw = radii[Math.floor(radii.length * 0.99)];
  built[sp.id] = { sp, leaves, trunk, bark, aspect: 2 * hw };
  console.log(sp.id, `tronc ${trunk.idx.length / 3} tri, feuillage ${leaves.idx.length / 3} tri, largeur/hauteur ${(2 * hw).toFixed(3)}`);
}

const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const png = async (img, jpeg) => { const s = sharp(Buffer.from(img.data), { raw: { width: img.w, height: img.h, channels: 4 } }); return jpeg ? s.removeAlpha().jpeg({ quality: 86 }).toBuffer() : s.png({ compressionLevel: 9 }).toBuffer(); };
const leafTex = doc.createTexture('feuilles').setImage(await png(leafAtlas)).setMimeType('image/png');
const leafMat = doc.createMaterial('feuilles').setBaseColorTexture(leafTex).setAlphaMode('MASK').setDoubleSided(true);
const addNode = (name, g, mat) => {
  const acc = (array, type) => doc.createAccessor().setArray(array).setType(type).setBuffer(buffer);
  const prim = doc.createPrimitive().setMaterial(mat).setIndices(acc(g.idx.length && g.pos.length / 3 < 65535 ? Uint16Array.from(g.idx) : g.idx, 'SCALAR'))
    .setAttribute('POSITION', acc(g.pos, 'VEC3')).setAttribute('NORMAL', acc(g.nor, 'VEC3')).setAttribute('TEXCOORD_0', acc(g.uv, 'VEC2'))
    .setAttribute('COLOR_0', acc(g.col, 'VEC3'));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
};
for (const [id, b] of Object.entries(built)) {
  const tex = doc.createTexture(`ecorce_${id}`).setImage(await png(b.bark, true)).setMimeType('image/jpeg');
  addNode(`${id}_wood`, b.trunk, doc.createMaterial(`ecorce_${id}`).setBaseColorTexture(tex));
  addNode(`${id}_leaves`, b.leaves, leafMat);
}
await io.write(path.join(OUT, 'models/trees.glb'), doc);

// ---------------------------------------------------------------- images des arbres lointains, tirées des mêmes maillages
const composite = [], clear = [];
for (const [name, id, yaw, x, y, w, h] of CARDS) {
  const b = built[id], f = frame(w * 2, h * 2), c = Math.cos(yaw), s = Math.sin(yaw);
  for (const [g, tex, cut] of [[b.trunk, b.bark, 0], [b.leaves, leafAtlas, 110]]) {
    for (let i = 0; i < g.idx.length; i += 3) {
      const v = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
      const q = v.map((j) => { const X = g.pos[j * 3] * c + g.pos[j * 3 + 2] * s, Z = -g.pos[j * 3] * s + g.pos[j * 3 + 2] * c; return [(X / b.aspect + 0.5) * f.w, (1 - g.pos[j * 3 + 1]) * f.h, Z]; });
      // le shader des cartes assombrit déjà le pied : on retire ce facteur de la lumière cuite
      raster(f, q, v.map((j) => [g.uv[j * 2], g.uv[j * 2 + 1]]), tex, v.map((j) => g.col[j * 3] / (0.72 + 0.28 * smooth(0.02, 0.55, g.pos[j * 3 + 1]))), 1, cut);
    }
  }
  const d = downsample(f);
  clear.push({ x, y, w, h });
  composite.push({ input: await png(d), left: x, top: y });
  console.log(`case ${name} : aspect ${b.aspect.toFixed(3)}`);
}
const atlasPath = path.join(OUT, 'textures/foliage.png');
const base = await sharp(atlasPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
for (const r of clear) for (let y = r.y; y < r.y + r.h; y++) base.data.fill(0, (y * base.info.width + r.x) * 4, (y * base.info.width + r.x + r.w) * 4);
const next = await sharp(base.data, { raw: { width: base.info.width, height: base.info.height, channels: 4 } }).composite(composite).png({ compressionLevel: 9 }).toBuffer();
await sharp(next).toFile(atlasPath);
await sharp(Buffer.from(leafAtlas.data), { raw: { width: leafAtlas.w, height: leafAtlas.h, channels: 4 } }).flatten({ background: '#8fa6c4' }).png().toFile(process.env.PREVIEW || path.join(OUT, '../feuilles_apercu.png'));
