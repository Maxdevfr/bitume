// Prépare le « Car Concept » Khronos (CC-BY 4.0) : textures réduites (WebP 1024), LOD sans intérieur pour l'IA.
// Usage : node make_concept_lods.mjs <CarConcept.glb> <dossier_sortie>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, compactPrimitive, textureCompress, weld, simplify } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const [, , input, outDir] = process.argv;
mkdirSync(outDir, { recursive: true });
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const DROP = /^(Interior|Engine|BodyHoodInterior|BodyHoodUnder|License|BodyWindshieldWipers|BodyUnderside|Axles)/;
const stats = (doc) => { let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; return Math.round(t); };

function sloppyAll(doc, ratio, minTris) {
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION'), idxAcc = prim.getIndices(); if (!idxAcc) continue;
    const idx = Uint32Array.from(idxAcc.getArray()); const tris = idx.length / 3;
    const target = Math.max(Math.min(tris, minTris), Math.floor(tris * ratio)) * 3;
    if (target >= idx.length) continue;
    const [out] = MeshoptSimplifier.simplifySloppy(idx, pos.getArray(), 3, null, target, 1.0);
    idxAcc.setArray(out); compactPrimitive(prim);
  }
}

async function make(name, { ratio, minTris, drop, textures }) {
  const doc = await io.read(input);
  const before = stats(doc);
  if (drop) for (const n of doc.getRoot().listNodes()) if (DROP.test(n.getName())) n.setMesh(null);
  // variantes de matériaux et effets coûteux : inutiles en jeu
  for (const ext of doc.getRoot().listExtensionsUsed()) if (['KHR_materials_variants', 'KHR_materials_transmission', 'KHR_materials_iridescence'].includes(ext.extensionName)) ext.dispose();
  await doc.transform(prune());
  if (textures) await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }));
  else for (const t of doc.getRoot().listTextures()) t.dispose();
  if (ratio < 1) sloppyAll(doc, ratio, minTris);
  await doc.transform(dedup(), prune());
  if (!textures) {   // sans texture, le flanc de pneu et le disque de frein deviennent blancs : on leur rend une couleur d'unie
    for (const m of doc.getRoot().listMaterials()) {
      if (!/light|Signal/i.test(m.getName()) && !m.getEmissiveTexture()) m.setEmissiveFactor([0, 0, 0]);   // émissif 1 sans sa texture → pièce blanche
      if (m.getName() === 'Tireside') { m.setBaseColorFactor([0.022, 0.022, 0.025, 1]); m.setRoughnessFactor(0.7); }
      if (m.getName() === 'Rim2') { m.setBaseColorFactor([0.6, 0.6, 0.63, 1]); m.setRoughnessFactor(0.34); m.setMetallicFactor(0.85); }   // jante miroir → blanc sur un LOD lisse
      if (m.getName() === 'Disc') { m.setBaseColorFactor([0.42, 0.42, 0.45, 1]); m.setRoughnessFactor(0.55); }
    }
  }
  await io.write(`${outDir}/${name}.glb`, doc);
  console.log(name, before, '->', stats(doc), 'tris');
}
await make('concept_lod0', { ratio: 1, minTris: 0, drop: false, textures: true });
await make('concept_lod1', { ratio: 0.11, minTris: 100, drop: true, textures: false });
await make('concept_lod2', { ratio: 0.03, minTris: 60, drop: true, textures: false });
