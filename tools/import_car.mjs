// Convertit un modèle de voiture GLB quelconque au format du jeu (mode « native » de carVisual.js) :
//   repère voiture (x gauche, y haut, z avant), sol y = 0, essieu arrière z = 0, nœuds wheel_xx / caliper_xx / steering_wheel,
//   matériaux regroupés par rôle (Paint, Glass, Headlight…), 3 niveaux de détail.
// Usage : node import_car.mjs <config.mjs> <clé> [--analyse]
// Dépendances (non fournies avec le jeu) : @gltf-transform/core + extensions, meshoptimizer, sharp, draco3dgltf.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier, MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import path from 'node:path';

const CFG = (await import(path.resolve(process.argv[2]))).default[process.argv[3]];
const key = process.argv[3], analyse = process.argv.includes('--analyse');
await MeshoptSimplifier.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(CFG.src);

// ---------------------------------------------------------------- lecture : un « morceau » par primitive, en repère monde
const parts = [];
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  // nom logique = premier ancêtre (ou le nœud) désigné par la config, sinon le nom du parent (les exports Sketchfab nomment les parents)
  const chain = []; for (let n = node; n && n.getName; n = n.getParentNode()) chain.push(n.getName());
  const name = (chain[1] || chain[0] || '').trim();
  const m = node.getWorldMatrix();
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  // matrice des normales = cofacteurs de la partie 3×3
  const c = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
    m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
    m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];
  for (const prim of mesh.listPrimitives()) {
    if (prim.getMode() !== 4) continue;
    const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), U = prim.getAttribute('TEXCOORD_0'), I = prim.getIndices();
    const n = P.getCount(), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), e = [];
    for (let i = 0; i < n; i++) {
      P.getElement(i, e); const [x, y, z] = e;
      pos[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; pos[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; pos[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (N) {
        N.getElement(i, e); const [a, b, d] = e, s = det < 0 ? -1 : 1;
        // c est rangé par colonnes : la ligne i de la matrice des cofacteurs est c[i], c[i+3], c[i+6]
        let nx = (c[0] * a + c[3] * b + c[6] * d) * s, ny = (c[1] * a + c[4] * b + c[7] * d) * s, nz = (c[2] * a + c[5] * b + c[8] * d) * s; const l = Math.hypot(nx, ny, nz) || 1;
        nor[i * 3] = nx / l; nor[i * 3 + 1] = ny / l; nor[i * 3 + 2] = nz / l;
      }
      if (U) { U.getElement(i, e); uv[i * 2] = e[0]; uv[i * 2 + 1] = e[1]; }
    }
    const idx = I ? Uint32Array.from({ length: I.getCount() }, (_, i) => I.getScalar(i)) : Uint32Array.from({ length: n }, (_, i) => i);
    if (det < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    const mat = prim.getMaterial();
    parts.push({ name, mat, matName: mat ? mat.getName() : '', pos, nor, uv, idx, hasN: !!N });
  }
}
const kept = parts.filter((p) => !(CFG.drop && (CFG.drop.test(p.name) || CFG.drop.test(p.matName))));

// ---------------------------------------------------------------- repère voiture
const centroid = (list) => { const s = [0, 0, 0]; let n = 0; for (const p of list) for (let i = 0; i < p.pos.length; i += 3) { s[0] += p.pos[i]; s[1] += p.pos[i + 1]; s[2] += p.pos[i + 2]; n++; } return s.map((v) => v / n); };
const bbox = (list) => { const mn = [1e12, 1e12, 1e12], mx = [-1e12, -1e12, -1e12]; for (const p of list) for (const i of p.idx) for (let k = 0; k < 3; k++) { const v = p.pos[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } return { mn, mx, size: mx.map((v, k) => v - mn[k]), c: mx.map((v, k) => (v + mn[k]) / 2) }; };
const all = bbox(kept);
const longAxis = all.size[0] > all.size[2] ? 0 : 2;
const pick = (rx) => kept.filter((p) => rx.test(p.name));
const fr = centroid(pick(CFG.front)), re = centroid(pick(CFG.rear));
const f = [0, 0, 0]; f[longAxis] = Math.sign(fr[longAxis] - re[longAxis]);
const l = [f[2], 0, -f[0]];   // gauche = haut × avant
const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
for (const p of kept) for (const arr of [p.pos, p.nor]) for (let i = 0; i < arr.length; i += 3) { const x = arr[i], y = arr[i + 1], z = arr[i + 2]; arr[i] = dot(l, x, y, z); arr[i + 1] = y; arr[i + 2] = dot(f, x, y, z); }

const isWheel = (p) => CFG.wheels.test(p.name), isCal = (p) => !!CFG.calipers && CFG.calipers.test(p.name);
// découpe d'un ensemble de morceaux selon un prédicat sur chaque triangle (centre de gravité)
function splitTris(p, fn) {
  const out = new Map();
  for (let t = 0; t < p.idx.length; t += 3) {
    const [a, b, c] = [p.idx[t], p.idx[t + 1], p.idx[t + 2]];
    const k = fn((p.pos[a * 3] + p.pos[b * 3] + p.pos[c * 3]) / 3, (p.pos[a * 3 + 1] + p.pos[b * 3 + 1] + p.pos[c * 3 + 1]) / 3, (p.pos[a * 3 + 2] + p.pos[b * 3 + 2] + p.pos[c * 3 + 2]) / 3);
    if (!out.has(k)) out.set(k, []); out.get(k).push(a, b, c);
  }
  return [...out].map(([k, idx]) => [k, { ...p, idx: Uint32Array.from(idx) }]);
}
const wb0 = bbox(kept.filter(isWheel));
const quad = (x, y, z) => (z > wb0.c[2] ? 'f' : 'r') + (x > wb0.c[0] ? 'l' : 'r');
const wheelParts = { fl: [], fr: [], rl: [], rr: [] };
for (const p of kept.filter(isWheel)) for (const [q, s] of splitTris(p, quad)) wheelParts[q].push(s);
const hubs = {}; for (const q in wheelParts) hubs[q] = bbox(wheelParts[q]);
const wbSrc = (hubs.fl.c[2] + hubs.fr.c[2]) / 2 - (hubs.rl.c[2] + hubs.rr.c[2]) / 2;
const scale = CFG.wheelbase / wbSrc;
const off = [(hubs.fl.c[0] + hubs.fr.c[0] + hubs.rl.c[0] + hubs.rr.c[0]) / 4, Math.min(...Object.values(hubs).map((h) => h.mn[1])), (hubs.rl.c[2] + hubs.rr.c[2]) / 2];
const done = new Set();
for (const p of kept) { if (done.has(p.pos)) continue; done.add(p.pos); for (let i = 0; i < p.pos.length; i += 3) for (let k = 0; k < 3; k++) p.pos[i + k] = (p.pos[i + k] - off[k]) * scale; }
for (const q in wheelParts) hubs[q] = bbox(wheelParts[q]);
const calParts = { fl: [], fr: [], rl: [], rr: [] };
for (const p of kept.filter(isCal)) for (const [q, s] of splitTris(p, (x, y, z) => (z > CFG.wheelbase / 2 ? 'f' : 'r') + (x > 0 ? 'l' : 'r'))) calParts[q].push(s);
let body = kept.filter((p) => !isWheel(p) && !isCal(p));
// la physique n'a qu'un rayon de roue : on ramène les roues avant / arrière à CFG.radius (autour du moyeu)
if (CFG.radius && !analyse) {
  for (const q in wheelParts) {
    const h = hubs[q], k = CFG.radius / (h.size[1] / 2), seen = new Set();
    for (const p of [...wheelParts[q], ...calParts[q]]) {
      // un même tableau de sommets peut servir à plusieurs quadrants : on copie avant de transformer
      if (!seen.has(p.pos)) { const c = p.pos.slice(); seen.add(c); p.pos = c; }
      for (let i = 0; i < p.pos.length; i += 3) { p.pos[i + 1] = CFG.radius + (p.pos[i + 1] - h.c[1]) * k; p.pos[i + 2] = h.c[2] + (p.pos[i + 2] - h.c[2]) * k; }
    }
    hubs[q] = bbox(wheelParts[q]);
  }
}

// triangles dont le texel vérifie CFG.paintTexel.is → peinture (pièces de carrosserie colorées dans la texture)
if (CFG.paintTexel && !analyse) {
  const { mats, is } = CFG.paintTexel, next = []; let moved = 0;
  for (const p of body) {
    const tex = p.mat && p.mat.getBaseColorTexture();
    if (!tex || !mats.test(p.matName)) { next.push(p); continue; }
    const { data, info } = await sharp(Buffer.from(tex.getImage())).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const yes = [], no = [], wrap = (v) => v - Math.floor(v);
    for (let t = 0; t < p.idx.length; t += 3) {
      const tri = [p.idx[t], p.idx[t + 1], p.idx[t + 2]];
      const u = wrap(tri.reduce((s, i) => s + p.uv[i * 2], 0) / 3), v = wrap(tri.reduce((s, i) => s + p.uv[i * 2 + 1], 0) / 3);
      const o = (Math.min(info.height - 1, Math.floor(v * info.height)) * info.width + Math.min(info.width - 1, Math.floor(u * info.width))) * info.channels;
      (is(data[o], data[o + 1], data[o + 2]) ? yes : no).push(...tri);
    }
    if (yes.length) { next.push({ ...p, idx: Uint32Array.from(yes), toPaint: true }); moved += yes.length / 3; }
    if (no.length) next.push({ ...p, idx: Uint32Array.from(no) });
  }
  body = next; console.log('triangles rattachés à la peinture :', moved);
}

// ---------------------------------------------------------------- composantes connexes (pour isoler un volant fondu dans l'habitacle)
function components(p) {
  const key = new Map(), vid = new Int32Array(p.pos.length / 3);
  for (let i = 0; i < vid.length; i++) { const k = `${Math.round(p.pos[i * 3] * 2000)},${Math.round(p.pos[i * 3 + 1] * 2000)},${Math.round(p.pos[i * 3 + 2] * 2000)}`; if (!key.has(k)) key.set(k, key.size); vid[i] = key.get(k); }
  const par = Int32Array.from({ length: key.size }, (_, i) => i);
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let t = 0; t < p.idx.length; t += 3) { const a = find(vid[p.idx[t]]); par[find(vid[p.idx[t + 1]])] = a; par[find(vid[p.idx[t + 2]])] = a; }
  const comp = new Map();
  for (let t = 0; t < p.idx.length; t += 3) { const r = find(vid[p.idx[t]]); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(p.idx[t], p.idx[t + 1], p.idx[t + 2]); }
  return [...comp.values()].map((idx) => ({ ...p, idx: Uint32Array.from(idx) }));
}

if (analyse) {
  console.log('échelle', scale.toFixed(4), 'avant', f, 'dimensions', bbox(kept).size.map((v) => v.toFixed(2)).join(' x '));
  for (const q in hubs) console.log(q, 'moyeu', hubs[q].c.map((v) => v.toFixed(3)).join(' '), 'rayon', (hubs[q].size[1] / 2).toFixed(3));
  const seen = new Map();
  for (const p of kept) { const k = p.name + ' | ' + p.matName; seen.set(k, [...(seen.get(k) || []), p]); }
  for (const [k, list] of seen) { const b = bbox(list); console.log(`${k.padEnd(48)} ${list.reduce((s, p) => s + p.idx.length / 3, 0).toString().padStart(7)} tri  c ${b.c.map((v) => v.toFixed(2)).join(' ')}  t ${b.size.map((v) => v.toFixed(2)).join(' ')} ${list[0].mat && list[0].mat.getBaseColorTexture() ? 'TEX' : ''}`); }
  if (CFG.steerSearch) {
    console.log('--- composantes pouvant appartenir au volant');
    for (const p of body.filter((p) => CFG.steerSearch.test(p.name))) for (const c of components(p)) {
      const b = bbox([c]), mx = Math.max(...b.size);
      if (mx > 0.2 && mx < 0.45 && Math.abs(b.c[0]) > 0.15 && b.c[1] > 0.45 && c.idx.length > 600) console.log(`  ${p.name}|${p.matName}  c ${b.c.map((v) => v.toFixed(3)).join(' ')}  t ${b.size.map((v) => v.toFixed(3)).join(' ')}  ${c.idx.length / 3} tri`);
    }
  }
  process.exit(0);
}

// ---------------------------------------------------------------- volant
let steer = body.filter((p) => CFG.steer && CFG.steer.test(p.name));
body = body.filter((p) => !steer.includes(p));
if (CFG.steerBox) {   // composantes connexes entièrement contenues dans la boîte du volant
  const { c, r, from } = CFG.steerBox, next = [];
  for (const p of body) {
    if (!from.test(p.name)) { next.push(p); continue; }
    const rest = [];
    for (const cp of components(p)) {
      const b = bbox([cp]);
      const inside = b.mn.every((v, k) => v >= c[k] - r[k]) && b.mx.every((v, k) => v <= c[k] + r[k]);
      if (inside) steer.push(cp); else rest.push(...cp.idx);
    }
    if (rest.length) next.push({ ...p, idx: Uint32Array.from(rest) });
  }
  body = next;
}
// centre et axe : plan des sommets (plus petite direction principale), puis cercle ajusté sur le bord extérieur de la jante
let steerCenter = null, steerAxis = null, steerRadius = 0;
if (steer.length) {
  const pts = []; for (const p of steer) for (const i of p.idx) pts.push([p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]]);
  const b = bbox(steer);
  const mean = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (p[i] - mean[i]) * (p[j] - mean[j]);
  // le volant est symétrique gauche/droite : son axe est dans le plan (y, z) → angle principal 2D
  const th = 0.5 * Math.atan2(2 * C[1][2], C[1][1] - C[2][2]);
  const inPlane = [0, Math.cos(th), Math.sin(th)];          // direction « haut » du volant
  let axis = [0, -inPlane[2], inPlane[1]]; if (axis[2] > 0) axis = axis.map((v) => -v);   // vers le conducteur (arrière)
  if (CFG.steerAxis) axis = CFG.steerAxis;
  const up = [0, -axis[2], axis[1]]; if (up[1] < 0) up.forEach((_, i) => { up[i] = -up[i]; });
  const uv = pts.map((p) => [p[0] - b.c[0], (p[1] - b.c[1]) * up[1] + (p[2] - b.c[2]) * up[2]]);
  const us = uv.map((q) => q[0]), vs = uv.map((q) => q[1]);
  const cu = (Math.min(...us) + Math.max(...us)) / 2;
  steerRadius = (Math.max(...us) - Math.min(...us)) / 2;
  const cv = Math.max(...vs) - steerRadius;                 // centre = sommet de la jante moins le rayon (les volants méplats faussent le milieu)
  steerCenter = [b.c[0] + cu, b.c[1] + up[1] * cv, b.c[2] + up[2] * cv];
  steerAxis = axis;
}

// ---------------------------------------------------------------- matériaux de sortie
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const texCache = new Map();
async function texInfo(tex, max) {
  const k = tex.getImage().byteLength + ':' + max + ':' + tex.getName() + tex.getURI();
  if (!texCache.has(k)) {
    const img = sharp(Buffer.from(tex.getImage())), meta = await img.metadata(), st = await sharp(Buffer.from(tex.getImage())).stats();
    const alpha = meta.hasAlpha && st.channels[3] && st.channels[3].min < 250;
    const r = img.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
    const data = alpha ? await r.png({ compressionLevel: 9 }).toBuffer() : await r.flatten().jpeg({ quality: 88 }).toBuffer();
    const avg = [0, 1, 2].map((i) => lin((st.channels[Math.min(i, st.channels.length - 1)].mean) / 255));
    texCache.set(k, { data, mime: alpha ? 'image/png' : 'image/jpeg', avg, alpha });
  }
  return texCache.get(k);
}
const test = (rx, v) => !!rx && rx.test(v);
function role(p, cabin) {
  const m = p.matName;
  if (p.toPaint || test(CFG.paint, m)) return 'Paint';
  if (test(CFG.glass, m) || test(CFG.glassNodes, p.name)) return 'Glass';
  if (test(CFG.lens, m)) return 'Lens';
  if (test(CFG.head, m)) return 'Headlight';
  if (test(CFG.tail, m)) return 'Taillight';
  if (test(CFG.disc, m)) return 'Disc';
  const tex = p.mat && p.mat.getBaseColorTexture();
  if (tex) return (cabin ? 'Cabin_' : 'Tex_') + m.replace(/[^A-Za-z0-9]+/g, '_');
  const metal = p.mat ? p.mat.getMetallicFactor() : 0, rough = p.mat ? p.mat.getRoughnessFactor() : 1;
  if (cabin) return rough < 0.45 || metal > 0.5 ? 'Cabin_gloss' : 'Cabin_matte';
  if (metal > 0.5) return 'Trim_metal';
  return rough < 0.45 ? 'Trim_gloss' : 'Trim_matte';
}
const BAKED = {
  Trim_matte: [0.0, 0.7], Trim_gloss: [0.1, 0.3], Trim_metal: [0.9, 0.35], Cabin_matte: [0.0, 0.8], Cabin_gloss: [0.5, 0.4],
};

// ---------------------------------------------------------------- fusion, soudure, simplification
function merge(list, withColor, coarse = false) {
  let nv = 0, ni = 0; for (const p of list) { nv += p.pos.length / 3; ni += p.idx.length; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  let v = 0, t = 0;
  for (const p of list) {
    pos.set(p.pos, v * 3); nor.set(p.nor, v * 3); uv.set(p.uv, v * 2);
    const c = (CFG.tint && CFG.tint[p.matName]) || (p.mat ? p.mat.getBaseColorFactor() : [1, 1, 1]);
    for (let i = 0; i < p.pos.length / 3; i++) col.set([c[0], c[1], c[2]], (v + i) * 3);
    for (const i of p.idx) idx[t++] = i + v;
    v += p.pos.length / 3;
  }
  // soudure : sommets identiques (position au dixième de mm, normale, uv, couleur)
  const map = new Map(), remap = new Uint32Array(nv); let n = 0; const keep = [];
  for (let i = 0; i < nv; i++) {
    const k = coarse ? `${Math.round(pos[i * 3] * 250)},${Math.round(pos[i * 3 + 1] * 250)},${Math.round(pos[i * 3 + 2] * 250)}${withColor ? `,${col[i * 3].toFixed(2)},${col[i * 3 + 1].toFixed(2)}` : ''}` : `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)},${Math.round(nor[i * 3] * 12)},${Math.round(nor[i * 3 + 1] * 12)},${Math.round(nor[i * 3 + 2] * 12)},${Math.round(uv[i * 2] * 2048)},${Math.round(uv[i * 2 + 1] * 2048)}${withColor ? `,${col[i * 3]},${col[i * 3 + 1]},${col[i * 3 + 2]}` : ''}`;
    let j = map.get(k); if (j === undefined) { j = n++; map.set(k, j); keep.push(i); } remap[i] = j;
  }
  const take = (a, s) => { const o = new Float32Array(n * s); for (let j = 0; j < n; j++) for (let q = 0; q < s; q++) o[j * s + q] = a[keep[j] * s + q]; return o; };
  return { pos: take(pos, 3), nor: take(nor, 3), uv: take(uv, 2), col: take(col, 3), idx: idx.map((i) => remap[i]) };
}
function simplify(g, ratio, error, coarse) {
  if (ratio >= 1 || g.idx.length < 300) return g;
  const attrs = new Float32Array(g.pos.length / 3 * 5);
  for (let i = 0; i < g.pos.length / 3; i++) attrs.set([g.nor[i * 3], g.nor[i * 3 + 1], g.nor[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]], i * 5);
  const target = Math.max(36, Math.floor(g.idx.length * ratio / 3) * 3);
  const [idx] = coarse ? MeshoptSimplifier.simplify(g.idx, g.pos, 3, target, error, ['Prune'])
    : MeshoptSimplifier.simplifyWithAttributes(g.idx, g.pos, 3, attrs, 5, [0.5, 0.5, 0.5, 0.3, 0.3], null, target, error, []);
  return { ...g, idx };
}
function renormal(g) {   // normales moyennées par sommet (niveaux lointains soudés par position)
  const n = new Float32Array(g.pos.length);
  for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [g.idx[t] * 3, g.idx[t + 1] * 3, g.idx[t + 2] * 3], P = g.pos;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const i of [a, b, c]) { n[i] += x; n[i + 1] += y; n[i + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return { ...g, nor: n };
}
function compact(g) {
  const map = new Int32Array(g.pos.length / 3).fill(-1), keep = []; const idx = new Uint32Array(g.idx.length);
  for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i]; if (map[v] < 0) { map[v] = keep.length; keep.push(v); } idx[i] = map[v]; }
  const take = (a, s) => { const o = new Float32Array(keep.length * s); for (let j = 0; j < keep.length; j++) for (let q = 0; q < s; q++) o[j * s + q] = a[keep[j] * s + q]; return o; };
  return { pos: take(g.pos, 3), nor: take(g.nor, 3), uv: take(g.uv, 2), col: take(g.col, 3), idx };
}

// ---------------------------------------------------------------- écriture
const BUDGET = CFG.budget || [230000, 36000, 9000], ERR = [0.004, 0.12, 0.2];
const cabinNames = new Set();
const SHELL_ERR = [0.004, 0.012, 0.03], WHEEL_ERR = [0.004, 0.05, 0.1];
const total = [...body, ...steer, ...Object.values(wheelParts).flat(), ...Object.values(calParts).flat()].reduce((s, p) => s + p.idx.length / 3, 0);
for (let li = 0; li < 3; li++) {
  const out = new Document(); const buf = out.createBuffer(); const scene = out.createScene('car');
  const mats = new Map();
  const material = async (name, sample) => {
    if (mats.has(name)) return mats.get(name);
    const m = out.createMaterial(name), s = sample.mat;
    if (BAKED[name]) m.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(BAKED[name][0]).setRoughnessFactor(BAKED[name][1]).setDoubleSided(true);
    else {
      const bc = s ? s.getBaseColorFactor() : [1, 1, 1, 1];
      m.setMetallicFactor(s ? s.getMetallicFactor() : 0).setRoughnessFactor(s ? Math.max(0.25, s.getRoughnessFactor()) : 0.8).setBaseColorFactor(bc).setDoubleSided(true);
      if (name === 'Paint') m.setBaseColorFactor([bc[0], bc[1], bc[2], 1]);
      else if (name === 'Glass') m.setAlphaMode('BLEND').setBaseColorFactor([0.02, 0.03, 0.04, 0.3]);
      else if (name === 'Lens') m.setAlphaMode('BLEND').setBaseColorFactor([0.8, 0.85, 0.9, 0.14]).setMetallicFactor(0).setRoughnessFactor(0.25);
      else {
        if (name === 'Headlight' && !(s && s.getBaseColorTexture())) m.setBaseColorFactor([0.75, 0.8, 0.86, 1]);
        if (name === 'Taillight' && !(s && s.getBaseColorTexture())) m.setBaseColorFactor([0.25, 0.012, 0.008, 1]);
        const tex = s && s.getBaseColorTexture();
        if (tex) {
          const info = await texInfo(tex, CFG.maxTex || 1024);
          const mr = s.getMetallicRoughnessTexture();   // sans elle, le facteur 1 rendait tout « métal pur », donc noir
          if (mr && li === 0) { const i = await texInfo(mr, 512); m.setMetallicRoughnessTexture(out.createTexture(name + '_mr').setImage(i.data).setMimeType(i.mime)); }
          else if (mr) { const st = await sharp(Buffer.from(mr.getImage())).stats(); m.setMetallicFactor(s.getMetallicFactor() * st.channels[2].mean / 255).setRoughnessFactor(Math.max(0.25, s.getRoughnessFactor() * st.channels[1].mean / 255)); }
          if (li === 0) {
            m.setBaseColorTexture(out.createTexture(name).setImage(info.data).setMimeType(info.mime));
            if (info.alpha && s.getAlphaMode() !== 'OPAQUE') m.setAlphaMode('MASK').setAlphaCutoff(0.4);
            const nt = s.getNormalTexture();
            if (nt) { const ni = await texInfo(nt, 512); m.setNormalTexture(out.createTexture(name + '_n').setImage(ni.data).setMimeType(ni.mime)); }
          } else m.setBaseColorFactor([bc[0] * info.avg[0], bc[1] * info.avg[1], bc[2] * info.avg[2], 1]);   // niveaux lointains : couleur moyenne
        }
      }
    }
    mats.set(name, m); return m;
  };
  const addNode = async (nodeName, list, origin, cabinNode) => {
    if (!list.length) return;
    const groups = new Map();
    for (const p of list) {
      const cabin = cabinNode || test(CFG.cabin, p.name);
      const r = role(p, cabin);
      if (cabin && r.startsWith('Cabin_')) cabinNames.add(r);
      if (li === 2 && cabin) continue;   // habitacle invisible à plus de 60 m
      if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p);
    }
    const mesh = out.createMesh(nodeName); let tris = 0;
    for (const [r, items] of groups) {
      let g = merge(items, !!BAKED[r], li > 0);
      const ratio = BUDGET[li] / total * (test(CFG.cabin, items[0].name) && li === 0 ? 1.25 : 1);
      const shell = li > 0 && (r === 'Paint' || r === 'Glass'), wheel = li > 0 && nodeName.startsWith('wheel');
      // roues et habitacle vus de loin : simplification « libre » (ignore la topologie des rayons, vis, coutures)
      const sloppy = li > 0 && (wheel || test(CFG.cabin, items[0].name)) && g.idx.length > 3000;
      if (sloppy) {
        const target = Math.max(36, Math.floor(g.idx.length * ratio / 3) * 3);
        const [idx] = MeshoptSimplifier.simplifySloppy(g.idx, g.pos, 3, null, target, wheel ? WHEEL_ERR[li] : ERR[li]);
        g = compact({ ...g, idx });
      } else g = compact(simplify(g, shell ? ratio * 2.5 : ratio, shell ? SHELL_ERR[li] : wheel ? WHEEL_ERR[li] : ERR[li], li > 0));
      if (li > 0) g = renormal(g);
      if (!g.idx.length) continue;
      const pos = g.pos.slice(); for (let i = 0; i < pos.length; i += 3) { pos[i] -= origin[0]; pos[i + 1] -= origin[1]; pos[i + 2] -= origin[2]; }
      const acc = (arr, type) => out.createAccessor().setArray(arr).setType(type).setBuffer(buf);
      const prim = out.createPrimitive().setAttribute('POSITION', acc(pos, 'VEC3')).setAttribute('NORMAL', acc(g.nor, 'VEC3'))
        .setIndices(acc(pos.length / 3 > 65535 ? g.idx : Uint16Array.from(g.idx), 'SCALAR')).setMaterial(await material(r, items[0]));
      const m = mats.get(r);
      if (BAKED[r]) prim.setAttribute('COLOR_0', acc(g.col, 'VEC3'));
      else if (m.getBaseColorTexture() || m.getNormalTexture() || m.getMetallicRoughnessTexture()) prim.setAttribute('TEXCOORD_0', acc(g.uv, 'VEC2'));
      mesh.addPrimitive(prim); tris += g.idx.length / 3;
    }
    scene.addChild(out.createNode(nodeName).setMesh(mesh).setTranslation(origin));
    return tris;
  };
  let tris = 0;
  tris += (await addNode('body', li === 0 ? body : [...body, ...steer], [0, 0, 0], false)) || 0;
  if (li === 0 && steer.length) tris += await addNode('steering_wheel', steer, steerCenter, true);
  for (const q of ['fl', 'fr', 'rl', 'rr']) {
    tris += await addNode('wheel_' + q, wheelParts[q], hubs[q].c, false);
    tris += (await addNode('caliper_' + q, calParts[q], hubs[q].c, false)) || 0;
  }
  await io.write(`${CFG.out}/${key}_lod${li}.glb`, out);
  console.log(`LOD${li} : ${Math.round(tris / 1000)}k triangles, ${mats.size} matériaux`);
}
const dims = bbox(kept).size, cg = CFG.cgHeight;
const r3 = (v) => +v.toFixed(3);
console.log(JSON.stringify({
  wheelbase: CFG.wheelbase, trackF: r3(hubs.fl.c[0] - hubs.fr.c[0]), trackR: r3(hubs.rl.c[0] - hubs.rr.c[0]), wheelRadius: r3((hubs.fl.size[1] + hubs.rl.size[1]) / 4),
  dims: { len: r3(dims[2]), wid: r3(dims[0]), hgt: r3(dims[1]) }, steerCenter: steerCenter && steerCenter.map(r3), steerAxis: steerAxis && steerAxis.map(r3), steerRadius: r3(steerRadius),
  cabinMats: [...cabinNames], cg,
}));
