// Produit les LOD de la Ferrari 458 (three.js examples) : decode Draco, retire l'interieur (LOD1/2), simplifie.
//  - LOD0 : simplification « sloppy » des pieces annexes, carrosserie intacte (216 k triangles).
//  - LOD1/2 : soudure des sommets (position seule) puis simplification topologique : la carrosserie garde sa forme et ses
//    normales d'origine restent valables (carVisual.js : keepNormals). Une simplification « sloppy » donnait une peinture tachetee.
// Usage : node make_ferrari_lods.mjs <ferrari.glb> <dossier_sortie> [lod0|lod1|lod2]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, compactPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import { mkdirSync } from 'node:fs';

const [, , input, outDir, only] = process.argv;
mkdirSync(outDir, { recursive: true });
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const INTERIOR = new Set(['interior_light', 'interior_dark', 'leather', 'carpet', 'carbon_fibre_trim', 'trim', 'wipers', 'steering_wheel']);


function stats(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
  return Math.round(tris);
}
function sloppyAll(doc, ratio, minTris, keep = {}) {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const posAcc = prim.getAttribute('POSITION');
      const idxAcc = prim.getIndices();
      const idx = Uint32Array.from(idxAcc.getArray());
      const tris = idx.length / 3;
      const r = keep[mesh.getName()] ?? ratio;
      const target = Math.max(Math.min(tris, minTris), Math.floor(tris * r)) * 3;
      if (target >= idx.length) continue;
      const [out] = MeshoptSimplifier.simplifySloppy(idx, posAcc.getArray(), 3, null, target, 1.0);
      idxAcc.setArray(out);
      compactPrimitive(prim);
    }
  }
}
/** Remplace chaque indice par celui du premier sommet situé à la même position (à 0,1 mm près) : la topologie redevient connexe. */
function weldedIndices(idx, pos) {
  const n = pos.length / 3, canon = new Uint32Array(n), map = new Map(), q = 1e-4;
  for (let v = 0; v < n; v++) {
    const key = Math.round(pos[3 * v] / q) + ',' + Math.round(pos[3 * v + 1] / q) + ',' + Math.round(pos[3 * v + 2] / q);
    const c = map.get(key); if (c === undefined) { map.set(key, v); canon[v] = v; } else canon[v] = c;
  }
  const out = []; for (let i = 0; i < idx.length; i += 3) { const a = canon[idx[i]], b = canon[idx[i + 1]], c = canon[idx[i + 2]]; if (a !== b && b !== c && a !== c) out.push(a, b, c); }
  return Uint32Array.from(out);
}

function reduceAll(doc, ratio, minTris, keep, errRel, label) {
  let sloppyFallbacks = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const posAcc = prim.getAttribute('POSITION'), idxAcc = prim.getIndices();
      const pos = posAcc.getArray(), src = Uint32Array.from(idxAcc.getArray());
      const tris = src.length / 3, r = keep[mesh.getName()] ?? ratio;
      const targetTris = Math.max(Math.min(tris, minTris), Math.floor(tris * r));
      if (targetTris >= tris) continue;
      const welded = weldedIndices(src, pos);
      let [out, err] = MeshoptSimplifier.simplify(welded, pos, 3, targetTris * 3, errRel, ['LockBorder']);
      if (out.length / 3 > targetTris * 1.8 + 40) {           // la topologie bloque : on relâche les bords
        [out, err] = MeshoptSimplifier.simplify(welded, pos, 3, targetTris * 3, errRel * 2.5, []);
      }
      if (out.length / 3 > targetTris * 2.2 + 60) {           // dernier recours
        const sl = MeshoptSimplifier.simplifySloppy(welded, pos, 3, null, targetTris * 3, 1.0); out = sl[0]; sloppyFallbacks++;
      }
      idxAcc.setArray(out); compactPrimitive(prim);
      if (process.env.V) console.log(`   ${label} ${mesh.getName().padEnd(18)} ${String(tris).padStart(7)} -> ${String(out.length / 3).padStart(6)}  (visé ${targetTris})`);
    }
  }
  if (sloppyFallbacks) console.log(`   (${sloppyFallbacks} primitives en repli « sloppy »)`);
}
async function make(name, { ratio, minTris, dropInterior, keep = {}, err, sloppy }) {
  if (only && !name.endsWith(only)) return;
  const doc = await io.read(input);
  doc.getRoot().listExtensionsUsed().forEach(e => { if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose(); });
  if (dropInterior) for (const node of doc.getRoot().listNodes()) if (INTERIOR.has(node.getName())) node.dispose();
  const before = stats(doc);
  await doc.transform(prune());
  if (sloppy) sloppyAll(doc, ratio, minTris, keep); else reduceAll(doc, ratio, minTris, keep, err, name);
  await doc.transform(dedup(), prune());
  // les UV ne servent a rien (materiaux sans texture) : on les retire
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) { const uv = p.getAttribute('TEXCOORD_0'); if (uv) { p.setAttribute('TEXCOORD_0', null); } }
  await doc.transform(prune());
  await io.write(`${outDir}/${name}.glb`, doc);
  console.log(name, before, '->', stats(doc), 'tris');
}
await make('ferrari_lod0', { sloppy: true, ratio: 0.45, minTris: 300, dropInterior: false, keep: { body: 1.0, glass: 0.9, chrome: 0.8, plastic_gray: 0.8, lights: 1, leds: 1, lights_red: 0.7, brakes: 0.7, metal: 0.8 } });
await make('ferrari_lod1', { ratio: 0.13, minTris: 120, dropInterior: true, err: 0.02 });
await make('ferrari_lod2', { ratio: 0.035, minTris: 60, dropInterior: true, err: 0.05 });
