// Végétation : arbres, buissons et touffes d'herbe en « cartes croisées » instanciées (1 appel de dessin par bloc).
// L'atlas (assets/textures/foliage.png) est photographié sur des modèles 3D Poly Haven par tools/bake_foliage.mjs.
// Les normales sont détournées dans le shader (mélange haut / sphère) pour un ombrage volumétrique malgré le plan plat.
import * as THREE from 'three';
import { mulberry32, clamp } from '../util.js';
import { SURF } from '../sim/vehicle.js';
import { Trees3D, MESH_OF, FADE_VERTEX, FADE_NOISE } from './trees3d.js';

const ATLAS = 2048;
// cellules de l'atlas : [x, y, largeur, hauteur, largeur affichée / hauteur]
export const TILES = {
  coniferA: [0, 0, 384, 1024, 0.67], coniferB: [384, 0, 384, 1024, 0.67], coniferC: [768, 0, 384, 1024, 0.689], coniferD: [1152, 0, 384, 1024, 0.689],
  broadA: [0, 1024, 682, 768, 1.851], broadB: [682, 1024, 682, 768, 1.191], broadC: [1364, 1024, 682, 768, 1.851],
  bushA: [1536, 0, 512, 512, 1.5], bushB: [1536, 512, 512, 512, 1.5], bushC: [0, 1792, 512, 256, 2.2], bushD: [512, 1792, 512, 256, 1.6],
  grassA: [1024, 1792, 512, 256, 1.7], grassB: [1536, 1792, 512, 256, 1.7],
};

function loadAtlas() {
  const tex = new THREE.TextureLoader().load('assets/textures/foliage.png');
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.flipY = false;   // v = 0 en haut de l'image
  return tex;
}

/** 3 plans verticaux croisés (0°, 60°, 120°), chacun en recto-verso ; pied à l'origine, hauteur 1, largeur 1. */
function crossedCards() {
  const pos = [], uv = [], idx = [];
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI / 3, c = Math.cos(a) * 0.5, s = Math.sin(a) * 0.5;
    const base = pos.length / 3;
    pos.push(-c, 0, -s, c, 0, s, c, 1, s, -c, 1, -s);
    uv.push(0, 1, 1, 1, 1, 0, 0, 0);          // flipY = false : v = 0 en haut de l'image
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    const b2 = pos.length / 3;
    pos.push(-c, 0, -s, c, 0, s, c, 1, s, -c, 1, -s);
    uv.push(0, 1, 1, 1, 1, 0, 0, 0);
    idx.push(b2, b2 + 2, b2 + 1, b2, b2 + 3, b2 + 2);   // face arrière (enroulement inversé)
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

export class Foliage {
  constructor(world, scene, opts = {}) {
    this.world = world; this.scene = scene;
    this.radius = opts.radius ?? 650; this.density = opts.density ?? 1;
    this.chunk = 160; this.chunks = new Map();
    this.castShadow = opts.shadows !== false;
    this.geo = crossedCards();
    this.atlas = loadAtlas();
    this.timeU = { value: 0 };
    // arbres proches en 3D : les cartes d'arbres s'effacent en deçà de uNear (uCam et non cameraPosition : vaut aussi pour les ombres)
    this.fade = { uCam: { value: new THREE.Vector3() }, uNear: { value: -100 }, uShadowNear: { value: -100 }, uTime: this.timeU };
    this.near = new Trees3D(scene, this.fade);
    // alphaToCoverage (le contexte a l'anticrénelage) : les feuilles ne scintillent pas en mouvement
    this.mat = new THREE.MeshStandardMaterial({ map: this.atlas, alphaTest: 0.38, alphaToCoverage: true, roughness: 0.92, metalness: 0, side: THREE.FrontSide });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.fade);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec4 aTile;\nattribute float aTree;\nuniform float uTime;\nvarying float vH;${FADE_VERTEX}`)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = uv * aTile.zw + aTile.xy;\n#endif\nvH = position.y;')
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(vec3(position.x * 1.6, position.y - 0.42, position.z * 1.6)), 0.72));')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.11;
transformed.x += sin(uTime * 1.2 + ph) * position.y * position.y * 0.035;
transformed.z += cos(uTime * 0.9 + ph * 1.3) * position.y * position.y * 0.025;
vFade = aTree > 0.5 ? treeFade() : 1.0;
if (vFade <= 0.0) transformed = vec3(0.0);   // entièrement relayée par l'arbre 3D : aucun pixel à remplir`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vH;${FADE_NOISE}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vFade < 1.0 && dither() >= vFade) discard;')
        .replace('#include <map_fragment>', `#include <map_fragment>
// les mipmaps diluent l'opacité : sans compensation les arbres lointains « fondent » et fourmillent
vec2 tx = vMapUv * ${ATLAS}.0, ddx = dFdx(tx), ddy = dFdy(tx);
diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.3 * max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))))));
diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.02, 0.55, vH);`);
    };
    // ombres portées (préréglages Moyen et plus) : même découpe d'atlas que le rendu
    this.depthMat = new THREE.MeshDepthMaterial({ map: this.atlas, alphaTest: 0.38 });
    this.depthMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.fade, { uNear: this.fade.uShadowNear });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aTile;\nattribute float aTree;${FADE_VERTEX}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (aTree > 0.5 && treeFade() <= 0.0) transformed = vec3(0.0);')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = uv * aTile.zw + aTile.xy;\n#endif');
    };
    this.grass = new Map();
    this.group = new THREE.Group(); scene.add(this.group);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3(); this._up = new THREE.Vector3(0, 1, 0); this._c = new THREE.Color();
    this.t = 0;
  }

  _tile(name) { const [x, y, w, h] = TILES[name]; return [x / ATLAS, y / ATLAS, w / ATLAS, h / ATLAS]; }

  _buildChunk(cx, cz) {
    const cells = this.chunk / 40, items = [];
    for (let a = 0; a < cells; a++) for (let b = 0; b < cells; b++) {
      const arr = this.world.treesInCell(cx * cells + a, cz * cells + b);
      const keep = this.density >= 1 ? arr : arr.filter((t, i) => (i * 0.6180339) % 1 < this.density);
      for (const t of keep) {
        const h = t.rot * 7.31 % 1, h2 = t.rot * 3.7 % 1;
        const tile = t.type === 0 ? ['coniferA', 'coniferB', 'coniferC', 'coniferD'][Math.floor(h * 4)] : ['broadA', 'broadB', 'broadC'][Math.floor(h2 * 3)];
        const ht = t.type === 0 ? (9.5 + 7.5 * t.s) * (0.92 + 0.16 * h) : (8.6 + 4.6 * t.s) * (0.9 + 0.2 * h2) * (tile === 'broadB' ? 1.15 : 1);
        const wide = ht * (0.92 + 0.16 * h2);
        items.push({ x: t.x, y: t.y - 0.3, z: t.z, w: wide * TILES[tile][4], wide, h: ht, tile, rot: t.rot, tint: 0.88 + 0.22 * (t.type === 0 ? h2 : h) });
      }
      const bushes = arr.bushes || [];
      for (const bsh of bushes) {
        if (this.density < 1 && (bsh.rot * 9.1) % 1 > this.density) continue;
        const tile = ['bushA', 'bushB', 'bushC', 'bushD'][Math.floor(bsh.rot * 7.7 % 4)], ht = (1.4 * bsh.s + 0.6) * (tile === 'bushC' ? 0.75 : 1);
        items.push({ x: bsh.x, y: bsh.y - 0.1, z: bsh.z, w: ht * TILES[tile][4], h: ht, tile, rot: bsh.rot, tint: 0.95 + 0.3 * ((bsh.rot * 5.3) % 1) });
      }
    }
    const trees = items.filter((it) => MESH_OF[it.tile]);
    const grp = this._instances(items, this.castShadow);
    grp.userData.trees = trees;
    return grp;
  }

  _instances(items, shadow) {
    if (!items.length) return new THREE.Group();
    // ordre aléatoire stable : les K premières instances forment toujours un sous-ensemble uniforme (réduction progressive à distance)
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor((((i * 2654435761) >>> 0) % 4096) / 4096 * (i + 1)); const tmp = items[i]; items[i] = items[j]; items[j] = tmp; }
    const inst = new THREE.InstancedMesh(this.geo, this.mat, items.length);
    const tiles = new Float32Array(items.length * 4), isTree = new Float32Array(items.length);
    items.forEach((it, i) => {
      this._q.setFromAxisAngle(this._up, it.rot); this._s.set(it.w, it.h, it.w); this._p.set(it.x, it.y, it.z);
      this._m.compose(this._p, this._q, this._s); inst.setMatrixAt(i, this._m);
      this._c.setRGB(it.tint, it.tint * (0.96 + ((it.rot * 11.7) % 1) * 0.08), it.tint * 0.95); inst.setColorAt(i, this._c);
      tiles.set(this._tile(it.tile), i * 4);
      isTree[i] = MESH_OF[it.tile] ? 1 : 0;
    });
    inst.geometry = this.geo.clone();
    inst.geometry.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 4));
    inst.geometry.setAttribute('aTree', new THREE.InstancedBufferAttribute(isTree, 1));
    inst.castShadow = shadow; inst.receiveShadow = false; inst.customDepthMaterial = this.depthMat;
    inst.computeBoundingSphere();
    // la sphère englobante des instances ignore la hauteur des cartes : on l'agrandit
    if (inst.boundingSphere) inst.boundingSphere.radius += 25;
    inst.userData.total = items.length;
    const grp = new THREE.Group(); grp.add(inst); this.group.add(grp);
    return grp;
  }

  /** Touffes d'herbe des bas-côtés : un bloc par tronçon de 48 m, semé uniquement sur la surface « herbe ». */
  _buildGrass(k) {
    const tr = this.world.track, rnd = mulberry32(9000 + k), items = [], o = { h: 0, nx: 0, ny: 1, nz: 0 }, p = [];
    const s0 = k * 48, s1 = Math.min(tr.length, s0 + 48), n = Math.round((s1 - s0) * 7 * this.density);
    for (let i = 0; i < n; i++) {
      const s = s0 + rnd() * (s1 - s0), side = rnd() < 0.5 ? 1 : -1;
      tr.at(s, p);
      const idx = Math.floor(s / tr.ds) % tr.n, nr = tr.nrm(idx);
      const d = side * (tr.halfW[idx] + 3.4 + rnd() * rnd() * 17);
      const x = p[0] + nr[0] * d, z = p[1] + nr[1] * d, rot = rnd() * 6.28, size = rnd(), kind = rnd();
      this.world.ground(x, z, o);
      if (o.surf !== SURF.GRASS || o.ny < 0.8) continue;
      const tile = kind < 0.5 ? 'grassA' : 'grassB', ht = 0.22 + 0.3 * size * size;
      items.push({ x, y: o.h - 0.04, z, w: ht * TILES[tile][4] * 1.3, h: ht, tile, rot, tint: 0.9 + 0.35 * size });
    }
    const grp = this._instances(items, false);
    grp.userData.s = (s0 + s1) / 2;
    return grp;
  }

  _updateGrass(camPos) {
    const tr = this.world.track, count = Math.ceil(tr.length / 48);
    if (!this.grassAt) this.grassAt = Array.from({ length: count }, (_, k) => { const c = tr.at(Math.min(tr.length - 1, k * 48 + 24), []); return [c[0], c[1]]; });
    let built = 0;
    for (let k = 0; k < count; k++) {
      const d = Math.hypot(this.grassAt[k][0] - camPos.x, this.grassAt[k][1] - camPos.z);
      let g = this.grass.get(k);
      if (!g && d < 120 && built < 1) { g = this._buildGrass(k); this.grass.set(k, g); built++; }
      if (g) g.visible = d < 105;
    }
  }

  /** Vide les blocs (changement de préréglage). */
  clearGrass() {
    for (const g of this.grass.values()) { this.group.remove(g); g.traverse((o) => { if (o.isInstancedMesh) { o.geometry.dispose(); o.dispose(); } }); }
    this.grass.clear();
  }

  update(dt, camPos) {
    this.t += dt; this.timeU.value = this.t;
    this._updateGrass(camPos);
    const R = this.radius, cs = this.chunk;
    const c0x = Math.floor((camPos.x - R) / cs), c1x = Math.floor((camPos.x + R) / cs);
    const c0z = Math.floor((camPos.z - R) / cs), c1z = Math.floor((camPos.z + R) / cs);
    let built = 0;
    for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
      const key = cx * 4099 + cz;
      if (this.chunks.has(key)) continue;
      const dx = (cx + 0.5) * cs - camPos.x, dz = (cz + 0.5) * cs - camPos.z;
      if (Math.hypot(dx, dz) > R + cs * 0.7) continue;
      if (built >= 2) continue;
      const grp = this._buildChunk(cx, cz); grp.userData.cx = cx; grp.userData.cz = cz; grp.userData.mx = (cx + 0.5) * cs; grp.userData.mz = (cz + 0.5) * cs;
      this.chunks.set(key, grp); built++; this.near.dirty = true;
    }
    for (const [key, grp] of this.chunks) {
      const dx = (grp.userData.cx + 0.5) * cs - camPos.x, dz = (grp.userData.cz + 0.5) * cs - camPos.z;
      const d = Math.hypot(dx, dz);
      if (d > R + cs * 1.6) { this.group.remove(grp); grp.traverse(o => { if (o.isInstancedMesh) { o.geometry.dispose(); o.dispose(); } }); this.chunks.delete(key); continue; }
      // densité décroissante avec la distance : plein jusqu'à ~280 m, 40 % vers la limite
      const f = clamp(1.25 - Math.max(0, d - cs * 0.7) / (R * 0.9), 0.38, 1);
      const inst = grp.children[0];
      if (inst && inst.userData.total) inst.count = Math.max(1, Math.round(inst.userData.total * f));
    }
    this.near.update(camPos, this.chunks);
  }
}
