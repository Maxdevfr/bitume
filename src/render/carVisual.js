// Visuel d'une voiture : modèle glTF (Ferrari 458 de three.js, LOD 0/1/2), roues articulées, peinture, feux, ombre.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Cluster } from './cluster.js';

const WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
const tmpM = new THREE.Matrix4(), tmpInv = new THREE.Matrix4();
const AX_X = new THREE.Vector3(1, 0, 0), AX_Z = new THREE.Vector3(0, 0, 1);

// Roues de la 458 : le pneu d'origine (432 triangles) était traversé par la jante (bord crénelé), et jante + disque
// partageaient le même métal blanc. On génère un vrai pneu, on sépare les matériaux et on ajoute des étriers fixes.
let wheelKit = null;
const tireCache = new Map();
function tireGeometry(ri, ro, hw, segments) {
  const key = [ri, ro, hw, segments].map((v) => v.toFixed(3)).join();
  if (!tireCache.has(key)) {
    const half = [[ri, -0.84], [ri + 0.022, -0.99], [ro - 0.034, -1], [ro - 0.012, -0.93], [ro - 0.001, -0.76],
      [ro, -0.46], [ro - 0.007, -0.43], [ro - 0.007, -0.36], [ro, -0.33]];
    const pts = [...half, [ro, -0.07], [ro - 0.007, -0.04], [ro - 0.007, 0.04], [ro, 0.07], ...half.slice().reverse().map(([r, a]) => [r, -a])];
    tireCache.set(key, new THREE.LatheGeometry(pts.map(([r, a]) => new THREE.Vector2(r, a * hw)), segments).rotateZ(-Math.PI / 2));
  }
  return tireCache.get(key);
}
function sportWheels(wheels, li) {
  if (!wheelKit) {
    const mat = (name, color, metalness, roughness, envK) => { const m = new THREE.MeshStandardMaterial({ name, color, metalness, roughness }); if (envK) { m.userData.envK = envK; m.envMapIntensity = envK; } return m; };
    const shape = new THREE.Shape(); shape.absarc(0, 0, 0.232, -0.62, 0.62, false); shape.absarc(0, 0, 0.15, 0.62, -0.62, true);
    wheelKit = {
      rim: mat('Rim', 0x85888f, 0.85, 0.4, 0.6), lip: mat('RimLip', 0xc4c7cc, 0.9, 0.24, 0.65), disc: mat('Disc', 0x55575c, 0.8, 0.45, 0.5),
      caliper: mat('Caliper', 0xe0a800, 0.25, 0.35),
      pad: new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.01, bevelSegments: 2 }).translate(0, 0, -0.025).rotateY(Math.PI / 2),
    };
  }
  wheels.forEach((w, i) => {
    const node = w.node;
    node.updateMatrixWorld(true);
    const inv = node.matrixWorld.clone().invert(), tires = [];
    node.traverse((o) => {
      if (!o.isMesh) return;
      if (o.material.name === 'Tires') tires.push(o);
      else if (/^brake/i.test(o.name)) o.material = wheelKit.disc;
      else if (/^rim/i.test(o.name)) o.material = wheelKit.lip;
      else if (o.material.name === 'metal_gray') o.material = wheelKit.rim;
    });
    for (const t of tires) {
      t.geometry.computeBoundingBox();
      const bb = t.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(t.matrixWorld));
      const ro = (bb.max.y - bb.min.y) / 2, mesh = new THREE.Mesh(tireGeometry(ro * 0.79, ro, (bb.max.x - bb.min.x) / 2, li === 0 ? 72 : 32), t.material);
      bb.getCenter(mesh.position); mesh.name = 'tire';
      t.removeFromParent(); node.add(mesh);
    }
    if (li === 0) {   // étrier : en arrière du disque à l'avant, en avant à l'arrière ; suit le braquage, ne tourne pas
      const cal = new THREE.Mesh(wheelKit.pad, wheelKit.caliper);
      cal.rotation.x = i < 2 ? 0.3 : Math.PI - 0.3;
      cal.position.x = i % 2 === 0 ? 0.025 : -0.025;
      w.pivot.add(cal);
    }
  });
}

/** Description des modèles 3D : fichiers LOD, noms des nœuds / matériaux. */
export const MODELS = {
  ferrari: {
    mode: 'flip', sportWheels: true, drl: 0.55, files: ['ferrari_lod0', 'ferrari_lod1', 'ferrari_lod2'], keepNormals: true,   // LOD soudés + simplifiés : les normales d'origine restent valables
    wheels: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'], paint: { Body_Color: 1 }, glass: ['Glass_Gray'], tail: ['Taillight_Glass'], head: ['Projector_Glass'],
    steer: { parts: ['steering_wheel'], ring: 'steering_leather' },
    cluster: { kind: 'dial', p: [0.346, 0.361, 1.063], n: [0, 0.17, -0.985], size: [0.118, 0.118] },   // sur le cadran jaune d'origine (repère voiture)
    cabinMats: ['plastic_gray', 'metal_gray', 'metal_chrome'], matte: ['Interior_dark', 'Carpet', 'Interior_light'],
    glowMats: ['Interior_light', 'Interior_dark', 'Leather', 'Leather_red', 'Carpet'],   // éclairés faiblement la nuit   // pièces qui tournent avec le volant, et la jante (donne le plan du volant)
  },
  concept: {
    mode: 'auto', drl: 0.55, files: ['concept_lod0', 'concept_lod1', 'concept_lod2'],
    wheels: ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'], paint: { 'Paint 1 Carmine': 1, 'Paint 2 Carmine': 0.42 }, glass: ['Glass'], tail: ['Brakelight'], head: ['Headlight'],
    cluster: { kind: 'strip', p: [-0.005, 0.243, 1.256], n: [0, 0.34, -0.94], size: [0.29, 0.066] },   // sur l'afficheur d'origine
    cabinMats: ['Hardware'], matte: ['Interior 1', 'Interior 2', 'Panel Sides', 'Floormat'],
    glowMats: ['Interior 1', 'Interior 2', 'Interior 3 Carmine', 'Floormat', 'Panel Sides'],
    steer: { parts: ['InteriorSteeringWheel01', 'InteriorSteeringWheel02', 'InteriorSteeringWheel03', 'InteriorSteeringWheel04', 'InteriorSteeringEmblem'], ring: 'InteriorSteeringWheel01' },
  },
  // modèles convertis par tools/import_car.mjs (« native » : repère voiture, sol y = 0, essieu arrière z = 0)
  aventador: {
    mode: 'native', baked: true, drl: 0.9, keepNormals: true, files: ['aventador_lod0', 'aventador_lod1', 'aventador_lod2'],
    wheels: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'], paint: { Paint: 1 }, glass: ['Glass'], tail: ['Taillight'], head: ['Headlight'],
    steer: { parts: ['steering_wheel'], ring: 'steering_wheel', axis: [0, 0.252, -0.968] },
    cluster: { kind: 'gt', p: [0.36, 0.294, 0.889], n: [0, 0.25, -0.968], size: [0.295, 0.099] },
    cheapInterior: ['Tex_Carbon', 'Tex_Engine', 'Trim_matte', 'Trim_metal'], cabinMats: ['Cabin_matte', 'Cabin_gloss'], matte: ['Cabin_matte', 'Cabin_gloss', 'Cabin_Interior', 'Cabin_Mesh', 'Cabin_Logo_on_Seats', 'Cabin_Sticker'],
    glowMats: ['Cabin_Interior', 'Cabin_Mesh', 'Cabin_Logo_on_Seats', 'Cabin_Sticker'],
  },
  skyline: {
    mode: 'native', baked: true, keepNormals: true, files: ['skyline_lod0', 'skyline_lod1', 'skyline_lod2'],
    wheels: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'], paint: { Paint: 1 }, glass: ['Glass'], tail: ['Taillight'], head: ['Headlight'],
    cheapInterior: ['Cabin_Dash', 'Cabin_Interior_Parts', 'Cabin_Roll_Cage', 'Tex_Parts', 'Tex_Bumper'],
    steer: { parts: ['steering_wheel'], ring: 'steering_wheel', axis: [0, 0.359, -0.933] },
    // sept cadrans à aiguilles posés sur les faces d'origine (qui n'ont ni vitesse ni compte-tours)
    cluster: { kind: 'classic', dials: [
      { type: 'rpm', p: [-0.301, 0.252, 0.394], r: 0.0495, n: [-0.06, 0.26, -0.96] }, { type: 'speed', p: [-0.430, 0.252, 0.394], r: 0.0495, n: [0.06, 0.26, -0.96] },
      { type: 'water', p: [-0.209, 0.164, 0.394], r: 0.044, n: [-0.09, 0.23, -0.97] }, { type: 'oil', p: [-0.521, 0.164, 0.394], r: 0.044, n: [0.09, 0.23, -0.97] },
      { type: 'fuel', p: [-0.198, 0.270, 0.388], r: 0.030, n: [-0.09, 0.23, -0.97] }, { type: 'volts', p: [-0.533, 0.270, 0.388], r: 0.030, n: [0.09, 0.23, -0.97] },
      { type: 'clock', p: [-0.629, 0.188, 0.404], r: 0.0248, n: [0, 0.14, -0.99] },
    ] },
    cabinMats: [], matte: ['Cabin_Floor_Fire', 'Cabin_Rear_Seat', 'Cabin_Seats', 'Cabin_Doors', 'Cabin_Body_Inside'],
    glowMats: ['Cabin_Doors', 'Cabin_Rear_Seat', 'Cabin_Floor_Fire', 'Cabin_Seats', 'Cabin_Roll_Cage', 'Cabin_Body_Inside', 'Cabin_Interior_Parts', 'Cabin_Dash', 'Cabin_Steering_Wheels'],
  },
};

export class CarAssets {
  constructor() { this.models = {}; this.ao = null; this.loaded = false; }
  async load(onProgress, keys = Object.keys(MODELS)) {
    const loader = new GLTFLoader();
    let done = 0; const total = keys.length * 3 + 1;
    for (const key of keys) {
      const cfg = MODELS[key];
      const gl = await Promise.all(cfg.files.map(async (f) => {
        const g = await loader.loadAsync(`assets/models/${f}.glb`);
        done++; if (onProgress) onProgress(done / total);
        return g;
      }));
      this.models[key] = { cfg, lods: gl.map((g) => g.scene) };
      this.models[key].lods.forEach((s, li) => this._tuneMaterials(s, cfg, li));
    }
    const img = await new THREE.ImageLoader().loadAsync('assets/models/ferrari_ao.png');
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
    const id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const lum = (d[i] + d[i + 1] + d[i + 2]) / 3; const a = 255 - lum; d[i] = d[i + 1] = d[i + 2] = a; d[i + 3] = 255; }
    cx.putImageData(id, 0, 0);
    this.ao = new THREE.CanvasTexture(cv);
    this.loaded = true;
  }
  get lods() { return this.models.ferrari ? this.models.ferrari.lods : []; }

  /** Les matériaux du fichier sont des valeurs par défaut : on les remplace par des matériaux plus réalistes. */
  _tuneMaterials(scene, cfg, li = 0) {
    const seen = new Set();
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      if (seen.has(m)) return; seen.add(m);
      if (cfg.glass.includes(m.name)) { m.color.set(0x070b10); m.map = null; m.metalness = 0.1; m.roughness = 0.05; m.transparent = true; m.opacity = 0.3; m.depthWrite = false; m.envMapIntensity = 1.2; m.side = THREE.DoubleSide; m.transmission = 0; m.name = 'Glass_Gray'; return; }
      if (cfg.paint[m.name] !== undefined) return;
      // LOD dont les textures ont été retirées : un facteur émissif 1 sans sa texture rend la pièce blanche et lumineuse
      const isLight = cfg.tail.includes(m.name) || cfg.head.includes(m.name) || /Signal|LED/i.test(m.name);
      if (m.emissive && !m.emissiveMap && !isLight) m.emissive.setRGB(0, 0, 0);
      if ((cfg.glowMats || []).includes(m.name)) m.userData.envK = 0.4;   // habitacle : moins de reflet du ciel (voir Sky.update)
      if (cfg.baked) { if (m.transparent) m.depthWrite = false; m.emissiveMap = !isLight && (cfg.glowMats || []).includes(m.name) ? m.map : null; return; }   // modèles convertis : matériaux déjà réglés à l'import
      switch (m.name) {
        case 'metal_chrome': m.color.set(0x14181d); m.metalness = 1; m.roughness = 0.5; break;   // rugosité 0,1 = reflet du soleil HDR qui blanchit les rétroviseurs   // chrome + miroirs : gris acier (un blanc pur saturait les rétros vus de l'intérieur)
        case 'metal_gray': m.color.set(0xb9bcc0); m.metalness = 0.95; m.roughness = 0.3; m.userData.envK = 0.6; break;
        case 'Tires': m.color.set(0x0a0a0a); m.metalness = 0; m.roughness = 0.88; break;
        case 'plastic_gray': m.color.set(0x24262a); m.metalness = 0.1; m.roughness = 0.55; break;
        case 'Carbon_Fiber': m.color.set(0x14161a); m.metalness = 0.35; m.roughness = 0.38; break;
        case 'Projector_Glass': m.color.set(0xdfe9f3); m.metalness = 0.2; m.roughness = 0.05; m.transparent = false; break;
        case 'Leather': m.color.set(0x25252a); m.roughness = 0.46; m.metalness = 0; m.userData.envK = 0.5; break;   // volant / sièges : cuir noir satiné (l'original gris clair faisait un volant « camouflage »)
        case 'Leather_red': m.roughness = 0.5; m.metalness = 0; m.userData.envK = 0.5; break;
        // habitacle : le fichier d'origine est en gris clair / blanc, ce qui sature en plein soleil vu de l'intérieur
        case 'Carpet': m.color.set(0x1b1c1f); m.metalness = 0; m.roughness = 0.8; m.envMapIntensity = 0.3; break;
        case 'Interior_light': m.color.set(0x3a3d43); m.metalness = 0.1; m.roughness = 0.55; m.userData.envK = 0.5; break;
        case 'Interior_dark': m.color.set(0x0e0e10); m.metalness = 0; m.roughness = 0.75; break;
        case 'Ferrari_Yellow': m.metalness = 0.2; m.roughness = 0.4; break;
        case 'Tireside': case 'Tiretread': m.metalness = 0; m.roughness = 0.9; m.emissiveIntensity = 0; break;
        case 'Mirror': m.metalness = 1; m.roughness = 0.04; break;
        case 'Rim2': if (li > 0) { m.color.set(0x9a9da4); m.metalness = 0.75; m.roughness = 0.4; m.envMapIntensity = 0.7; } else { m.metalness = 0.85; m.roughness = 0.3; } break;   // jante : argent satiné (le miroir d'origine renvoie tout le ciel)
        default: if (m.name !== 'Taillight_Glass' && m.name !== 'Brakelight' && m.name !== 'Headlight') { m.metalness = Math.min(m.metalness, 0.5); m.roughness = Math.max(m.roughness, 0.45); }
      }
    });
    // habitacle (LOD complet seulement) : matériau « physique » pour pouvoir atténuer le reflet spéculaire de la lune la nuit (voir _cabinTone)
    if (li === 0) {
      const cabin = [...(cfg.glowMats || []), ...(cfg.cabinMats || [])], conv = new Map();
      scene.traverse((o) => {
        const m = o.isMesh && o.material;
        if (!m || !cabin.includes(m.name) || m.isMeshPhysicalMaterial) return;
        let q = conv.get(m);
        if (!q) {
          if ((cfg.matte || []).includes(m.name)) {
            // garniture mate : Lambert (le PBR garde un reflet spéculaire de la lune qui lavait l'habitacle en bleu la nuit)
            q = new THREE.MeshLambertMaterial({ color: m.color, emissive: m.emissive, map: m.map, normalMap: m.normalMap, emissiveMap: m.emissiveMap, side: m.side, vertexColors: m.vertexColors, alphaTest: m.alphaTest });
            if (m.normalScale) q.normalScale.copy(m.normalScale);
            q.userData = { ...m.userData }; delete q.userData.envK;
          } else { q = new THREE.MeshPhysicalMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(q, m); q.userData = m.userData; }
          q.name = m.name; conv.set(m, q);
        }
        o.material = q;
      });
    }
  }
}

let aoMat = null, proxyMat = null, vcMat = null;
const _qs = new THREE.Quaternion();
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const STEER_RATIO = 5.5;   // rotation du volant / braquage des roues
/** Normale du plan d'un volant (plus petit axe d'inertie des sommets de la jante), en repère voiture, dirigée vers le conducteur (vers l'arrière). */
function wheelPlaneNormal(ring) {
  ring.updateWorldMatrix(true, false);
  const pos = ring.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 4000)), pts = [], mean = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += step) { const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(ring.matrixWorld); pts.push(p); mean.add(p); }
  mean.divideScalar(pts.length);
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) { const x = p.x - mean.x, y = p.y - mean.y, z = p.z - mean.z; xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z; }
  const tr = xx + yy + zz, a = new THREE.Vector3(0.3, 0.5, 0.8).normalize();   // plus petit vecteur propre de C = plus grand de tr·I − C (itération de puissance)
  for (let k = 0; k < 60; k++) a.set(tr * a.x - (xx * a.x + xy * a.y + xz * a.z), tr * a.y - (xy * a.x + yy * a.y + yz * a.z), tr * a.z - (xz * a.x + yz * a.y + zz * a.z)).normalize();
  if (a.z > 0) a.negate();   // le conducteur regarde vers +Z : l'axe pointe vers lui, une rotation positive est donc anti-horaire pour lui (= braquage à gauche)
  return a;
}
/** Copie d'un attribut en Float32 (dé-normalisé) : indispensable pour fusionner des maillages glTF quantifiés et non quantifiés. */
function toF32(a) {
  const n = a.count, s = a.itemSize, out = new Float32Array(n * s);
  for (let i = 0; i < n; i++) { out[i * s] = a.getX(i); if (s > 1) out[i * s + 1] = a.getY(i); if (s > 2) out[i * s + 2] = a.getZ(i); if (s > 3) out[i * s + 3] = a.getW(i); }
  return new THREE.BufferAttribute(out, s);
}
/** Géométrie neuve (positions [+ normales] en Float32, toujours indexée) transformée par la matrice m. */
function cleanGeometry(src, m, withNormals) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', toF32(src.attributes.position));
  if (withNormals && src.attributes.normal) g.setAttribute('normal', toF32(src.attributes.normal));
  const n = g.attributes.position.count;
  g.setIndex(src.index ? new THREE.BufferAttribute(Uint32Array.from(src.index.array), 1) : new THREE.BufferAttribute(Uint32Array.from({ length: n }, (_, i) => i), 1));
  if (m) g.applyMatrix4(m);
  if (withNormals && !g.attributes.normal) g.computeVertexNormals();
  return g;
}
CarVisual_cacheInit();
function CarVisual_cacheInit() {}

export class CarVisual {
  /**
   * @param {CarAssets} assets
   * @param {object} spec  fiche physique (dims, wheelbase…)
   * @param {object} o     { paint: '#b3141a', lod: 0|1|'ai', scene }
   */
  constructor(assets, spec, o = {}) {
    this.spec = spec; this.assets = assets;
    this.root = new THREE.Group();
    this.paintColor = new THREE.Color(o.paint || '#b3141a');
    this.paintMats = [];
    this.tailMats = []; this.headMats = [];
    this.lods = [];              // { group, wheels:[{pivot, inner}], steering, dist }
    const lodIdx = o.lods || [0];
    for (const li of lodIdx) this.lods.push(this._buildLod(li));
    for (const l of this.lods) this.root.add(l.group);
    // ombre portée : les maillages visibles ne la projettent pas ; un maillage unique (toutes pièces du LOD le plus léger),
    // sur le calque 1 (vu seulement par la caméra d'ombre), le fait en un seul appel de dessin. Créé à la 1re mise à jour (roues en place).
    for (const l of this.lods) l.group.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    this.proxy = null;
    this.activeLod = -1; this.setLod(0);
    // ombre de contact (AO)
    if (!aoMat) aoMat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: assets.ao, opacity: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.62 * 1.12, 5.2 * (spec.wheelbase / 2.6)), aoMat);
    this.shadow.rotation.order = 'YXZ'; this.shadow.renderOrder = 2;
    this.brake = 0; this.lightsOn = false; this.reverse = false;
    this.q0 = new THREE.Quaternion(); this.q1 = new THREE.Quaternion();
    this.deform = null;
  }

  _buildLod(li) {
    const spec = this.spec, entry = this.assets.models[spec.model || 'ferrari'], cfg = entry.cfg;
    const src = entry.lods[li];
    const model = src.clone(true);
    model.updateMatrixWorld(true);
    const wheels = []; let steering = null, orient = null, body = new THREE.Group(), mode = cfg.mode;
    const group = new THREE.Group();
    if (mode === 'flip' || mode === 'native') {
      // Ferrari : le modèle regarde vers -Z, X vers la droite → rotation de π autour de Y ; roues détachées sur des pivots
      // « native » : modèle déjà dans le repère voiture (x gauche, y haut, z avant), sol en y = 0, essieu arrière en z = 0
      const hubs = mode === 'flip' ? cfg.wheels.map(n => new THREE.Vector3().setFromMatrixPosition(model.getObjectByName(n).matrixWorld)) : null;
      const frontZ = hubs ? (hubs[0].z + hubs[1].z) / 2 : 0;
      const zShift = mode === 'flip' ? spec.wheelbase * (1 - spec.frontWeight) + frontZ : -spec.wheelbase * spec.frontWeight;
      for (let i = 0; i < 4; i++) {
        const node = model.getObjectByName(cfg.wheels[i]);
        node.removeFromParent();
        const pivot = new THREE.Group(), inner = new THREE.Group();
        node.position.set(0, 0, 0); node.quaternion.identity();
        inner.rotation.order = 'YXZ'; inner.add(node); pivot.add(inner);
        // étrier (modèles convertis) : suit le braquage mais ne tourne pas avec la roue ; au loin il est fondu dans la roue
        const cal = mode === 'native' && model.getObjectByName(cfg.wheels[i].replace('wheel', 'caliper'));
        if (cal) { cal.removeFromParent(); cal.position.set(0, 0, 0); (li === 0 ? pivot : node).add(cal); }
        wheels.push({ pivot, inner, node, spin: node });
      }
      steering = model.getObjectByName('steering_wheel') || null;
      body.add(model); if (mode === 'flip') model.rotation.y = Math.PI; model.position.set(0, 0, zShift);
      body.position.set(0, -spec.cgHeight, 0);
      group.add(body); for (const w of wheels) group.add(w.pivot);
    } else {
      // Modèle d'orientation inconnue : on la déduit de la position des 4 roues (avant/arrière, gauche/droite), puis on
      // redresse les roues (livrées braquées) et on sépare l'étrier de la roue pour qu'il ne tourne pas.
      const info = cfg.wheels.map((name) => {
        const w = model.getObjectByName(name);
        let best = null, bestVol = -1;
        w.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); const s = o.geometry.boundingBox.getSize(new THREE.Vector3()); const vol = s.x * s.y * s.z; if (vol > bestVol) { bestVol = vol; best = o; } } });
        const bb = best.geometry.boundingBox, sz = bb.getSize(new THREE.Vector3());
        const thin = sz.x <= sz.y && sz.x <= sz.z ? 0 : sz.y <= sz.z ? 1 : 2;          // axe de roue = dimension la plus fine
        const axle = new THREE.Vector3().setFromMatrixColumn(best.matrixWorld, thin).normalize();
        const center = bb.getCenter(new THREE.Vector3()).applyMatrix4(best.matrixWorld);
        const radius = (thin === 0 ? (sz.y + sz.z) : thin === 1 ? (sz.x + sz.z) : (sz.x + sz.y)) / 4;
        return { w, axle, center, radius };
      });
      const mid = (a, b) => info[a].center.clone().add(info[b].center).multiplyScalar(0.5);
      const fwd = mid(0, 1).sub(mid(2, 3)).normalize();           // avant = roues « Front »
      const lft = mid(0, 2).sub(mid(1, 3)).normalize();           // gauche = roues « L »
      const up = fwd.clone().cross(lft).normalize();
      lft.copy(up).cross(fwd).normalize();
      const M = new THREE.Matrix4().makeBasis(lft, up, fwd);      // colonnes : axes de la voiture exprimés dans le repère du modèle
      const R = info.reduce((s, i) => s + i.radius, 0) / 4;
      const scale = THREE.MathUtils.clamp(spec.wheelRadius / R, 0.7, 1.4);
      orient = new THREE.Group();
      orient.quaternion.setFromRotationMatrix(M.clone().transpose());
      orient.scale.setScalar(scale);
      // position : essieu avant à +a, centré en X, moyeux à la hauteur physique
      const carOf = (v) => v.clone().applyMatrix4(M.clone().transpose()).multiplyScalar(scale);
      const hubs = info.map(i => carOf(i.center));
      const zf = (hubs[0].z + hubs[1].z) / 2, xc = (hubs[0].x + hubs[1].x + hubs[2].x + hubs[3].x) / 4, yh = hubs.reduce((s, h) => s + h.y, 0) / 4;
      orient.position.set(-xc, (-spec.cgHeight + spec.wheelRadius) - yh, spec.wheelbase * (1 - spec.frontWeight) - zf);
      for (let i = 0; i < 4; i++) {
        const { w, axle } = info[i];
        w.updateWorldMatrix(true, false);
        const node = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld);
        const q0 = new THREE.Quaternion(); w.getWorldQuaternion(q0);
        // axe de roue projeté dans le plan horizontal du modèle, puis écart angulaire avec l'axe « gauche »
        const ap = axle.clone().addScaledVector(up, -axle.dot(up)).normalize();
        if (ap.dot(lft) < 0) ap.negate();
        const yaw0 = Math.atan2(lft.clone().cross(ap).dot(up), lft.dot(ap));
        const qBase = new THREE.Quaternion().setFromAxisAngle(up, -yaw0).multiply(q0);
        let pad = null; w.traverse((o) => { if (/BrakePad/.test(o.name)) pad = o; });
        const steer = new THREE.Group(); steer.position.copy(node);
        w.removeFromParent(); w.position.set(0, 0, 0); w.quaternion.copy(qBase); w.scale.set(1, 1, 1); steer.add(w);
        if (pad) { pad.removeFromParent(); pad.position.set(0, 0, 0); pad.quaternion.copy(qBase); steer.add(pad); }
        orient.add(steer);
        wheels.push({ steer, node: w, spin: w, hub: node.clone(), qBase, pad });
      }
      orient.add(model);
      body.add(orient);
      group.add(body);
      this._axes = { up, lft };
      this.modelInfo = { scale, radius: R, wheelbase: hubs[0].z - hubs[2].z, trackF: Math.abs(hubs[0].x - hubs[1].x), trackR: Math.abs(hubs[2].x - hubs[3].x) };
    }
    if (cfg.sportWheels && li < 2) sportWheels(wheels, li);
    // volant : pièces tournant autour de la normale du plan de la jante
    let steerParts = null;
    if (li === 0 && cfg.steer) {
      group.updateMatrixWorld(true);
      const ring = model.getObjectByName(cfg.steer.ring);
      const parts = cfg.steer.parts.map((n) => model.getObjectByName(n)).filter(Boolean);
      if (parts.length && (cfg.steer.axis || (ring && ring.geometry))) {
        const n = cfg.steer.axis ? new THREE.Vector3(...cfg.steer.axis).normalize() : wheelPlaneNormal(ring);
        steerParts = parts.map((node) => { const pq = node.parent.getWorldQuaternion(new THREE.Quaternion()).invert(); return { node, base: node.quaternion.clone(), axis: n.clone().applyQuaternion(pq).normalize() }; });
      }
    }
    // matériaux par voiture : peinture, feux
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (li === 0 && o.name === 'steering_red_lights') { this.shiftMat = this.shiftMat || new THREE.MeshStandardMaterial({ color: 0x2a0606, emissive: 0xff2a10, emissiveIntensity: 0, roughness: 0.4 }); o.material = this.shiftMat; o.castShadow = false; return; }
      const n = o.material.name;
      if (cfg.paint[n] !== undefined) o.material = this._paintMaterial(li, cfg.paint[n], n);
      else if (cfg.tail.includes(n)) o.material = this._tailMaterial(o.material);
      else if (cfg.head.includes(n)) o.material = this._headMaterial(o.material);
      o.castShadow = li < 2; o.receiveShadow = false;
    });
    if (li > 0) {
      const tag = `lod${li}-${spec.model || 'ferrari'}`;
      const keepN = !!cfg.keepNormals;
      // pièces « ordinaires » (garnitures, pneus, jantes…) : un seul maillage à couleurs par sommet ; peinture, vitres et feux restent à part
      const special = (m) => this.paintMats.includes(m) || this.tailMats.includes(m) || this.headMats.includes(m) || m.name === 'Glass_Gray' || m.transparent || (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0);
      this._merge(mode === 'flip' || mode === 'native' ? body : model, tag + '-body', keepN, special);
      wheels.forEach((w, i) => this._merge(w.node, `${tag}-wheel${i}`, keepN, special));
    }
    return { group, wheels, steering, steerParts, body, li, mode, axes: this._axes || null };
  }

  _paintMaterial(li, k = 1, name = 'Body_Color') {
    const col = this.paintColor.clone().multiplyScalar(k);
    const m = li === 0
      ? new THREE.MeshPhysicalMaterial({ color: col, metalness: 0.7, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.7 })
      : new THREE.MeshStandardMaterial({ color: col, metalness: 0.65, roughness: 0.36, envMapIntensity: 0.7 });
    m.name = name; m.userData.k = k;
    this.paintMats.push(m);
    return m;
  }
  _tailMaterial(src) {
    const m = src.clone(); m.emissive = new THREE.Color(0xff1208); m.emissiveIntensity = 0.05; m.color.set(0x6a0a08); m.roughness = 0.15;
    this.tailMats.push(m); return m;
  }
  _headMaterial(src) {
    const m = src.clone(); m.emissive = new THREE.Color(0xeaf3ff); m.emissiveIntensity = 0;
    this.headMats.push(m); return m;
  }

  /** Fusionne les maillages d'un sous-arbre par matériau (moins d'appels de dessin).
   *  Les normales sont recalculées (le décimateur laisse des normales incohérentes) et la géométrie est mise en cache. */
  _merge(root, key, keepNormals = false, special = null) {
    root.updateWorldMatrix(true, true);
    tmpInv.copy(root.matrixWorld).invert();
    const groups = new Map();
    const meshes = [];
    root.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) meshes.push(o); });
    if (special && !vcMat) vcMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.45, envMapIntensity: 0.8, name: 'Trim_VC' });
    for (const m of meshes) {
      const vc = special && !special(m.material);
      const gk = vc ? '__vc' : (m.material.name || m.material.uuid);
      if (!groups.has(gk)) groups.set(gk, { mat: vc ? vcMat : m.material, items: [], cast: m.castShadow, vc });
      groups.get(gk).items.push(m);
    }
    for (const [gk, grp] of groups) {
      const ck = key + '|' + gk;
      let merged = CarVisual._mergeCache.get(ck);
      if (!merged) {
        const geos = grp.items.map((m) => {
          tmpM.multiplyMatrices(tmpInv, m.matrixWorld);
          const g = cleanGeometry(m.geometry, tmpM, keepNormals);
          if (grp.vc) {   // couleur du matériau d'origine inscrite dans chaque sommet
            const c = m.material.color || new THREE.Color(1, 1, 1), n = g.attributes.position.count, col = new Float32Array(n * 3);
            const own = m.material.vertexColors ? m.geometry.attributes.color : null;   // couleurs déjà portées par les sommets (modèles convertis)
            for (let i = 0; i < n; i++) { col[i * 3] = c.r * (own ? own.getX(i) : 1); col[i * 3 + 1] = c.g * (own ? own.getY(i) : 1); col[i * 3 + 2] = c.b * (own ? own.getZ(i) : 1); }
            g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          }
          return g;
        });
        let g = geos.length > 1 ? mergeGeometries(geos) : geos[0];
        g = mergeVertices(g, 1e-3); if (!keepNormals) g.computeVertexNormals();
        merged = g; CarVisual._mergeCache.set(ck, merged);
      }
      const mesh = new THREE.Mesh(merged, grp.mat); mesh.castShadow = grp.cast;
      for (const m of grp.items) m.removeFromParent();
      root.add(mesh);
    }
  }

  /** Maillage d'ombre : LOD 2 entier (roues à leur place au repos), positions seules, partagé entre voitures du même modèle. */
  _makeProxy(v) {
    const key = `proxy|${this.spec.model || 'ferrari'}|${this.spec.id || this.spec.name}`;
    let geo = CarVisual._mergeCache.get(key);
    if (!geo) {
      const np = this.paintMats.length, nt = this.tailMats.length, nh = this.headMats.length;
      const l = this._buildLod(2);
      this.paintMats.length = np; this.tailMats.length = nt; this.headMats.length = nh;   // matériaux du mandataire : jamais affichés
      this._animate(l, v);
      l.group.updateMatrixWorld(true);
      const geos = [];
      l.group.traverse((o) => {
        if (!o.isMesh) return;
        geos.push(cleanGeometry(o.geometry, o.matrixWorld, false));
      });
      geo = mergeGeometries(geos, false); geo.computeBoundingSphere();
      CarVisual._mergeCache.set(key, geo);
    }
    if (!proxyMat) proxyMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const m = new THREE.Mesh(geo, proxyMat);
    m.castShadow = true; m.receiveShadow = false; m.layers.set(1);
    this.root.add(m); this.proxy = m;
  }

  /** Vue intérieure : on masque les vitres (sinon voile blanc devant la caméra). */
  setInterior(on) {
    if (this._interior === on) return; this._interior = on;
    // _tuneMaterials renomme les vitres glTF en Glass_Gray
    const glassNames = this.assets.models[this.spec.model || 'ferrari'].cfg.glass;
    for (const l of this.lods) l.group.traverse((o) => { if (o.isMesh && o.material && (o.material.name === 'Glass_Gray' || glassNames.includes(o.material.name))) o.visible = !on; });
    // habitacle fermé qui couvre l'écran : matériaux simples en vue intérieure (environ 2 ms par image sur puce Intel)
    const cheap = this.assets.models[this.spec.model || 'ferrari'].cfg.cheapInterior;
    if (cheap) this.lods[0].group.traverse((o) => {
      if (!o.isMesh || !cheap.includes((o.userData.rich || o.material).name)) return;
      if (on && !o.userData.rich) {
        const m = o.material; o.userData.rich = m;
        if (!m.userData.cheap) {
          const q = new THREE.MeshLambertMaterial({ name: m.name, map: m.map, normalMap: m.normalMap, emissiveMap: m.emissiveMap, side: m.side, vertexColors: m.vertexColors, alphaTest: m.alphaTest });
          q.color = m.color; q.emissive = m.emissive;   // mêmes objets : la teinte jour / nuit et la lueur suivent
          Object.defineProperty(m.userData, 'cheap', { value: q, writable: true });   // non énumérable : userData est copié par clone()
        }
        o.material = m.userData.cheap;
      } else if (!on && o.userData.rich) { o.material = o.userData.rich; delete o.userData.rich; }
    });
    if (!on) this.showCluster(false);
  }
  /** Combiné et éclairage de l'habitacle : seulement en vue intérieure (pas depuis le capot ni le pare-chocs). */
  showCluster(b) {
    if (this._cl === b) return; this._cl = b;
    if (b && !this.cluster) this._makeCluster();
    if (this.cluster) this.cluster.mesh.visible = b;
    if (!b) this._glow(0);
  }
  /** Combiné d'instruments posé sur le compteur d'origine du modèle (voiture du joueur, vue intérieure seulement). */
  _makeCluster() {
    const entry = this.assets.models[this.spec.model || 'ferrari'], cfg = entry && entry.cfg.cluster;
    if (!cfg) return;
    const eye = new THREE.Vector3(...this.spec.cam.cockpit);
    this.cluster = new Cluster(cfg, eye);
    this.root.add(this.cluster.mesh);
    this.glowMats = [];
    const names = entry.cfg.glowMats || [];
    this.lods[0].group.traverse((o) => { if (o.isMesh && o.material && names.includes(o.material.name) && !this.glowMats.includes(o.material)) this.glowMats.push(o.material); });
    // habitacle : mêmes matériaux + garnitures ; couleur de base mémorisée (matériaux partagés entre voitures : ne jamais composer deux fois)
    const amb = entry.cfg.ambient || []; this.ambientMats = [];   // bandeaux d'ambiance (éteints de jour, allumés la nuit)
    this.lods[0].group.traverse((o) => { if (o.isMesh && o.material && amb.includes(o.material.name) && !this.ambientMats.includes(o.material)) this.ambientMats.push(o.material); });
    this.cabinMats = [...this.glowMats];
    this.lods[0].group.traverse((o) => { const m = o.isMesh && o.material; if (m && (entry.cfg.cabinMats || []).includes(m.name) && !this.cabinMats.includes(m)) this.cabinMats.push(m); });
    for (const m of this.cabinMats) if (!m.userData.baseColor) m.userData.baseColor = m.color.clone();
  }
  /** Teinte de l'habitacle selon l'heure : un peu plus lumineux de jour, nettement plus sombre la nuit (il est à l'abri de la lune et du ciel). */
  _cabinTone(night) {
    const k = 1.1 - 0.8 * night;
    if (!this.cabinMats || Math.abs((this._cabK ?? -1) - k) < 0.01) return; this._cabK = k;
    for (const m of this.cabinMats) { m.color.copy(m.userData.baseColor).multiplyScalar(k); if (m.isMeshPhysicalMaterial) m.specularIntensity = 1 - 0.92 * night; }
  }
  /** Éclairage d'ambiance chaud de l'habitacle la nuit (émissif ambré : pas de lumière supplémentaire, donc pas de recompilation de shaders). */
  _glow(k) {
    if (!this.glowMats || Math.abs((this._glowK || 0) - k) < 0.02) return; this._glowK = k;
    for (const m of this.glowMats) { m.emissive.setRGB(0.0075, 0.0034, 0.0014).multiplyScalar(m.emissiveMap ? k * 4 : k); m.emissiveIntensity = 1; }
    for (const m of this.ambientMats || []) m.color.copy(m.userData.full).multiplyScalar(0.05 + 0.95 * k);
  }
  setPaint(hex) { this.paintColor.set(hex); for (const m of this.paintMats) m.color.copy(this.paintColor).multiplyScalar(m.userData.k ?? 1); }
  setLod(i) {
    if (this.activeLod === i) return;
    this.activeLod = i;
    this.lods.forEach((l, k) => { l.group.visible = k === Math.min(i, this.lods.length - 1); });
  }

  /** Pose interpolée + animation des roues, volant, feux. */
  update(v, alpha, opts = {}) {
    const root = this.root;
    const x = v.ppx + (v.px - v.ppx) * alpha, y = v.ppy + (v.py - v.ppy) * alpha, z = v.ppz + (v.pz - v.ppz) * alpha;
    root.position.set(x, y, z);
    this.q0.set(v.pqx, v.pqy, v.pqz, v.pqw); this.q1.set(v.qx, v.qy, v.qz, v.qw);
    root.quaternion.copy(this.q0).slerp(this.q1, alpha);
    const l = this.lods[Math.min(this.activeLod, this.lods.length - 1)];
    this._animate(l, v);
    if (this.cluster) this._cabinTone(opts.night || 0);
    if (this.cluster && this._cl) { this.cluster.update(v, opts, this.spec, performance.now()); this._glow(opts.night || 0); }
    if (this.shiftMat) this.shiftMat.emissiveIntensity = clamp01((v.rpm / v.spec.engine.redline - 0.8) / 0.12) * 1.2;
    if (!this.proxy) this._makeProxy(v);
    // feux
    const brake = v.brkEff > 0.05 || v.input.handbrake > 0.5 ? 1 : 0;
    this.brake += (brake - this.brake) * 0.35;   // lissé : sert aux halos des feux (effects.js)
    // disques de frein incandescents : chauffent avec la puissance dissipée, refroidissent avec le vent relatif
    if (!this.discInit) this._initDiscs();
    if (this.discMats.length) {
      const now = performance.now(), dt = Math.min(0.05, (now - (this._ht || now)) / 1000); this._ht = now;
      this.heat = clamp01(this.heat + v.brkEff * v.speed * 0.0042 * dt - this.heat * (0.25 + 0.02 * v.speed) * dt);
      const k = this.heat * this.heat * 2.6;
      for (const m of this.discMats) { m.emissive.setRGB(1.0, 0.27, 0.05); m.emissiveIntensity = k; }
    }
    const t = this.lightsOn ? 0.55 : 0.04;
    const e = brake ? 3.2 : t;
    for (const m of this.tailMats) m.emissiveIntensity = e;
    const drl = (MODELS[this.spec.model] || MODELS.ferrari).drl || 0;   // feux de jour (voitures modernes)
    for (const m of this.headMats) m.emissiveIntensity = this.lightsOn ? 2.2 : drl;
    // ombre de contact au sol
    let gy = 1e9, c = 0;
    for (const w of v.wheels) if (w.contact) { gy = Math.min(gy, w.cy); c++; }
    // voiture posée mais physique pas encore lancée (menu, intro) : aucune roue « en contact », on prend le sol sous elle
    if (c === 0 && v.speed < 0.5 && v.world) {
      const g = this._shadowG || (this._shadowG = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 });
      v.world.ground(x, z, g);
      if (Math.abs(v.py - g.h) < 1.2) { gy = g.h; c = 4; }
    }
    if (c === 0) { this.shadow.visible = false; }
    else {
      this.shadow.visible = true;
      const fx = v.r02, fz = v.r22, sh = this.spec.wheelbase * (1 - 2 * this.spec.frontWeight) * 0.5;   // les taches de roues du décalque tombent sous les essieux
      this.shadow.position.set(x + fx * sh, gy + 0.03, z + fz * sh);
      this.shadow.rotation.set(-Math.PI / 2, 0, 0);
      this.shadow.rotation.order = 'YXZ'; this.shadow.rotation.y = Math.atan2(fx, fz) + Math.PI;
    }
  }

  /** Matériaux de disques : clonés par voiture (les matériaux d'un modèle sont partagés entre toutes ses instances). */
  _initDiscs() {
    this.discInit = true; this.discMats = []; this.heat = 0;
    const map = new Map();
    this.root.traverse((o) => {
      const m = o.material; if (!o.isMesh || !m || Array.isArray(m) || !/disc|rotor/i.test(m.name || '') || !m.emissive) return;
      let c = map.get(m); if (!c) { c = m.clone(); c.name = m.name; map.set(m, c); this.discMats.push(c); }
      o.material = c;
    });
  }

  _animate(l, v) {
    const rest = this.spec.susp.restLen;
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i], vw = l.wheels[i];
      if (l.mode === 'flip' || l.mode === 'native') {
        vw.pivot.position.set(w.mx, w.my - w.L, w.mz);
        vw.pivot.rotation.y = w.steer;
        vw.inner.rotation.set(l.mode === 'native' ? w.spin : -w.spin, l.mode === 'native' ? 0 : Math.PI, 0);
      } else {
        const up = l.axes.up, lf = l.axes.lft;
        vw.steer.position.set(vw.hub.x + up.x * (rest - w.L), vw.hub.y + up.y * (rest - w.L), vw.hub.z + up.z * (rest - w.L));
        vw.steer.quaternion.setFromAxisAngle(up, w.steer);
        vw.spin.quaternion.setFromAxisAngle(lf, w.spin).multiply(vw.qBase);
      }
    }
    if (l.steerParts) { const ang = v.steerAngle * STEER_RATIO; for (const sp of l.steerParts) sp.node.quaternion.copy(sp.base).premultiply(_qs.setFromAxisAngle(sp.axis, ang)); }
  }

  dispose() {
    this.root.removeFromParent(); this.shadow.removeFromParent();
    // seulement ce qui est propre à cette voiture : le reste est partagé entre voitures du même modèle
    this.shadow.geometry.dispose();
    if (this.cluster) { this.cluster.tex.dispose(); this.cluster.mesh.geometry.dispose(); }
    if (this.mirrorGlass) for (const m of this.mirrorGlass.children) m.geometry.dispose();
  }
}
CarVisual._mergeCache = new Map();
