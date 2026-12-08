// Modèles du bord de piste → versions légères dans assets/models/track/.
//   SRC=<dossier> OUT=assets/models/track node import_trackside.mjs
// <SRC> : old_tyre/, concrete_road_barrier_02/, modular_chainlink_fence/ (Poly Haven, glTF 1k), extra/wire_alpha.png,
//         ferris/ferris.glb et caravan/caravan.glb (Objaverse, voir CREDITS.md).
// Dépendances (non fournies avec le jeu) : @gltf-transform/core, extensions, functions, meshoptimizer, sharp, draco3dgltf.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { metalRough } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import fs from 'node:fs';

const SRC = process.env.SRC, OUT = process.env.OUT || 'assets/models/track';
await MeshoptSimplifier.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'meshopt.decoder': MeshoptDecoder });
fs.mkdirSync(OUT, { recursive: true });

/** Lit un modèle et renvoie ses morceaux en repère monde : [{ node, mat, pos, nor, uv, idx }]. */
async function load(file) {
  const doc = await io.read(file);
  await doc.transform(metalRough());
  const parts = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), U = prim.getAttribute('TEXCOORD_0'), I = prim.getIndices();
      const n = P.getCount(), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), t = [];
      for (let i = 0; i < n; i++) {
        const p = P.getElement(i, t);
        pos.set([m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]], i * 3);
        if (N) { const v = N.getElement(i, t); const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2], y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2], z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2], l = Math.hypot(x, y, z) || 1; nor.set([x / l, y / l, z / l], i * 3); }
        if (U) uv.set(U.getElement(i, t).slice(0, 2), i * 2);
      }
      const idx = I ? Uint32Array.from(I.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
      parts.push({ node: node.getName() || node.listParents()[0]?.getName?.() || '', mesh: mesh.getName(), mat: prim.getMaterial(), pos, nor, uv, idx });
    }
  }
  return parts;
}

function merge(list) {
  const nv = list.reduce((s, p) => s + p.pos.length / 3, 0), ni = list.reduce((s, p) => s + p.idx.length, 0);
  const out = { pos: new Float32Array(nv * 3), nor: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), idx: new Uint32Array(ni) };
  let v = 0, i = 0;
  for (const p of list) {
    out.pos.set(p.pos, v * 3); out.nor.set(p.nor, v * 3); out.uv.set(p.uv, v * 2);
    for (let k = 0; k < p.idx.length; k++) out.idx[i + k] = p.idx[k] + v;
    v += p.pos.length / 3; i += p.idx.length;
  }
  return out;
}

/** Réduit à ~target triangles ; `sloppy` si les coutures empêchent la réduction normale. Supprime les sommets inutiles. */
function reduce(g, target, err = 0.05) {
  let idx = g.idx;
  if (idx.length / 3 > target) {
    idx = MeshoptSimplifier.simplify(g.idx, g.pos, 3, target * 3, err)[0];
    if (idx.length / 3 > target * 1.6) idx = MeshoptSimplifier.simplifySloppy(g.idx, g.pos, 3, null, target * 3, err * 2)[0];
  }
  const map = new Map(), pos = [], nor = [], uv = [], out = new Uint32Array(idx.length);
  for (let k = 0; k < idx.length; k++) {
    const a = idx[k]; let b = map.get(a);
    if (b === undefined) { b = map.size; map.set(a, b); pos.push(...g.pos.subarray(a * 3, a * 3 + 3)); nor.push(...g.nor.subarray(a * 3, a * 3 + 3)); uv.push(...g.uv.subarray(a * 2, a * 2 + 2)); }
    out[k] = b;
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), idx: out };
}

/** Applique f(x,y,z) aux positions, et r (rotation seule) aux normales. */
function move(g, f, r) {
  for (let i = 0; i < g.pos.length; i += 3) {
    g.pos.set(f(g.pos[i], g.pos[i + 1], g.pos[i + 2]), i);
    if (r) g.nor.set(r(g.nor[i], g.nor[i + 1], g.nor[i + 2]), i);
  }
  return g;
}
function box(geos) {
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const g of geos) for (let i = 0; i < g.pos.length; i++) { mn[i % 3] = Math.min(mn[i % 3], g.pos[i]); mx[i % 3] = Math.max(mx[i % 3], g.pos[i]); }
  return { mn, mx, size: mx.map((v, k) => v - mn[k]), mid: mx.map((v, k) => (v + mn[k]) / 2) };
}

const jpg = async (tex, size) => tex && { data: await sharp(Buffer.from(tex.getImage())).resize(size, size, { fit: 'inside' }).jpeg({ quality: 86 }).toBuffer(), mime: 'image/jpeg' };

/** meshes : [{ name, geo, color, tex?, rough, metal, alpha? }] */
async function write(name, meshes) {
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene();
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  for (const m of meshes) {
    const mat = doc.createMaterial(m.name).setBaseColorFactor([...(m.color || [1, 1, 1]), 1]).setRoughnessFactor(m.rough ?? 0.8).setMetallicFactor(m.metal ?? 0);
    if (m.tex) {
      mat.setBaseColorTexture(doc.createTexture(m.name).setImage(m.tex.data).setMimeType(m.tex.mime));
      mat.getBaseColorTextureInfo().setWrapS(10497).setWrapT(10497);
    }
    if (m.alpha) mat.setAlphaMode('BLEND').setDoubleSided(true);
    const prim = doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', acc('VEC3', m.geo.pos)).setAttribute('NORMAL', acc('VEC3', m.geo.nor))
      .setIndices(acc('SCALAR', m.geo.pos.length / 3 < 65536 ? Uint16Array.from(m.geo.idx) : m.geo.idx));
    if (m.tex) prim.setAttribute('TEXCOORD_0', acc('VEC2', m.geo.uv));
    scene.addChild(doc.createNode(m.name).setMesh(doc.createMesh(m.name).addPrimitive(prim)));
  }
  await io.write(`${OUT}/${name}.glb`, doc);
  const b = box(meshes.map((m) => m.geo));
  console.log(`${name} : ${meshes.map((m) => `${m.name} ${m.geo.idx.length / 3} tris`).join(', ')} ; ${b.size.map((v) => v.toFixed(2)).join(' x ')} m ; ${(fs.statSync(`${OUT}/${name}.glb`).size / 1024) | 0} Ko`);
}
const ph = (n) => `${SRC}/${n}/${n}.gltf`;

// ---- pile de 6 pneus couchés (posée au sol, axe vertical)
{
  const parts = await load(ph('old_tyre'));
  let one = reduce(merge(parts), 100, 0.25);
  const b = box([one]);
  move(one, (x, y, z) => [x - b.mid[0], z - b.mid[2], -(y - b.mid[1])], (x, y, z) => [x, z, -y]);   // l'axe de la roue devient vertical
  const h = box([one]).size[1];
  const stack = [0, 1, 2, 3, 4, 5].map((k) => {
    const a = k * 2.2, c = Math.cos(a), s = Math.sin(a);
    return move({ ...one, pos: one.pos.slice(), nor: one.nor.slice() }, (x, y, z) => [x * c + z * s + 0.012 * (k % 3), y + h / 2 + k * h * 0.98, -x * s + z * c], (x, y, z) => [x * c + z * s, y, -x * s + z * c]);
  });
  await write('tyres', [{ name: 'tyre', geo: merge(stack), tex: await jpg(parts[0].mat.getBaseColorTexture(), 256), color: [0.7, 0.7, 0.7], rough: 0.9 }]);
}
// ---- muret béton (longueur selon X, posé au sol)
{
  const parts = await load(ph('concrete_road_barrier_02'));
  const g = reduce(merge(parts), 220, 0.05), b = box([g]);
  move(g, (x, y, z) => [x - b.mid[0], y - b.mn[1], z - b.mid[2]]);
  await write('barrier', [{ name: 'concrete', geo: g, tex: await jpg(parts[0].mat.getBaseColorTexture(), 512), rough: 0.9 }]);
}
// ---- grillage : un panneau de fil (texture découpée) + un poteau
{
  const parts = await load(ph('modular_chainlink_fence'));
  // le fil : un rectangle de 4 m (la texture se répète), à la place du maillage d'origine
  const wire = {
    pos: new Float32Array([-2, 0.08, 0, 2, 0.08, 0, 2, 2.42, 0, -2, 2.42, 0]), nor: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uv: new Float32Array([0, 1, 2, 1, 2, 0, 0, 0]), idx: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  const post = reduce(merge(parts.filter((p) => /post_middle/.test(p.node) || /post_middle/.test(p.mesh))), 48, 0.3);
  const bp = box([post]);
  move(post, (x, y, z) => [x - bp.mid[0], y - bp.mn[1], z - bp.mid[2]]);
  const wmat = parts.find((p) => /wire/.test(p.mat.getName())).mat;
  const rgb = await sharp(Buffer.from(wmat.getBaseColorTexture().getImage())).resize(512, 512).removeAlpha().raw().toBuffer();
  const al = await sharp(`${SRC}/extra/wire_alpha.png`).resize(512, 512).greyscale().toColourspace('b-w').raw().toBuffer();
  const rgba = Buffer.alloc(512 * 512 * 4);
  for (let i = 0; i < 512 * 512; i++) { rgba.set(rgb.subarray(i * 3, i * 3 + 3), i * 4); rgba[i * 4 + 3] = al[i * (al.length / (512 * 512))]; }
  const tex = { data: await sharp(rgba, { raw: { width: 512, height: 512, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer(), mime: 'image/png' };
  if (!tex.data.length) throw new Error('texture vide');
  await write('fence', [{ name: 'wire', geo: wire, tex, alpha: true, rough: 0.5, metal: 0.6 }, { name: 'post', geo: post, color: [0.35, 0.37, 0.39], rough: 0.5, metal: 0.7 }]);
}
// ---- grande roue (≈ 48 m), les ampoules à part pour les allumer la nuit
{
  const parts = await load(`${SRC}/ferris/ferris.glb`);
  const isBulb = (p) => /bulb/i.test(`${p.node} ${p.mesh}`);
  const bulbs = reduce(merge(parts.filter(isBulb).length ? parts.filter(isBulb) : [parts[parts.length - 1]]), 1600, 0.3);
  const frame = reduce(merge(parts.slice(0, parts.length - 1)), 16000, 0.004);
  const b = box([frame, bulbs]), k = 48 / b.size[1];
  for (const g of [frame, bulbs]) move(g, (x, y, z) => [(x - b.mid[0]) * k, (y - b.mn[1]) * k, (z - b.mid[2]) * k]);
  await write('ferris', [{ name: 'frame', geo: frame, color: [0.62, 0.63, 0.66], rough: 0.5, metal: 0.4 }, { name: 'bulbs', geo: bulbs, color: [0.9, 0.85, 0.7] }]);
}
// ---- caravane (≈ 6,5 m) : une couleur par matériau
{
  const parts = await load(`${SRC}/caravan/caravan.glb`);
  const colors = new Map();
  for (const p of parts) {
    const t = p.mat.getBaseColorTexture();
    let c = p.mat.getBaseColorFactor().slice(0, 3);
    if (t) { const s = await sharp(Buffer.from(t.getImage())).removeAlpha().stats(); c = s.channels.slice(0, 3).map((ch, i) => c[i] * Math.pow(ch.mean / 255, 2.2)); }
    const key = c.map((v) => v > 0.55 ? 'W' : v > 0.12 ? 'M' : 'D').join('');
    if (!colors.has(key)) colors.set(key, { c, list: [] });
    colors.get(key).list.push(p);
  }
  const groups = [...colors.values()];
  const total = parts.reduce((s, p) => s + p.idx.length / 3, 0);
  const geos = groups.map((g) => { const m = merge(g.list); return reduce(m, Math.max(24, Math.round(1500 * (m.idx.length / 3) / total)), 0.02); });
  const b = box(geos), long = Math.max(b.size[0], b.size[2]), k = 6.5 / long;
  for (const g of geos) move(g, (x, y, z) => [(x - b.mid[0]) * k, (y - b.mn[1]) * k, (z - b.mid[2]) * k]);
  await write('caravan', geos.map((geo, i) => ({ name: `c${i}`, geo, color: groups[i].c, rough: 0.45 })));
}
