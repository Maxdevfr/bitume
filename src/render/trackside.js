// Bord de piste en modèles 3D (piles de pneus, murets béton, grillage de sécurité, caravanes des campings, grande roue).
// Tout est instancié par secteurs de piste ; un secteur n'est dessiné que près de la caméra. Modèles : tools/import_trackside.mjs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mulberry32, smoothstep } from '../util.js';

const SECTOR = 200;
const RANGE = { tyre: 230, concrete: 320, wire: 300, post: 220 };

async function loadParts() {
  const loader = new GLTFLoader(), parts = {};
  await Promise.all(['tyres', 'barrier', 'fence', 'ferris', 'caravan'].map(async (f) => {
    const gltf = await loader.loadAsync(`assets/models/track/${f}.glb`);
    const list = [];
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material, wire = m.name === 'wire';
      if (m.map) m.map.anisotropy = 4;
      const mat = new THREE.MeshLambertMaterial({ map: m.map, color: m.color, side: wire ? THREE.DoubleSide : THREE.FrontSide, transparent: wire, depthWrite: !wire });
      mat.name = m.name;
      list.push({ name: m.name, geo: o.geometry, mat });
    });
    parts[f] = list;
  }));
  return parts;
}

/** Guirlandes de la grande roue (nuit) : couronnes et rayons de points lumineux, dans le plan XY du modèle (axe à 25 m). */
function ferrisLamps() {
  const pos = [], col = [];
  const tints = [[1, 0.75, 0.35], [1, 0.2, 0.25], [0.3, 0.6, 1]];
  const add = (r, a, t) => { for (const z of [-3, 3]) { pos.push(Math.cos(a) * r, 25 + Math.sin(a) * r, z); col.push(...tints[t]); } };
  for (let k = 0; k < 72; k++) add(21.5, k / 72 * Math.PI * 2, Math.floor(k / 6) % 3);
  for (let k = 0; k < 40; k++) add(13, k / 40 * Math.PI * 2, 0);
  for (let k = 0; k < 12; k++) for (let r = 3; r < 21; r += 2.6) add(r, k / 12 * Math.PI * 2, k % 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.1, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
}

export async function buildTrackside(world, scene) {
  const tr = world.track, def = world.def, T = def.trackside;
  const parts = await loadParts();
  const group = new THREE.Group(); scene.add(group);
  const g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
  const rnd = mulberry32(2406);
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const buckets = new Map();   // « type|secteur » → matrices
  const near = [];             // { mesh, x, z, range }
  const put = (type, s, x, y, z, ang) => {
    const key = `${type}|${Math.floor(s / SECTOR)}`;
    let a = buckets.get(key); if (!a) { a = []; buckets.set(key, a); }
    q.setFromAxisAngle(up, ang);
    a.push(new THREE.Matrix4().compose(p.set(x, y, z), q, type === 'tyre' ? tall : one));
  };
  const tall = new THREE.Vector3(1.05, 1.45, 1.05);   // piles d'environ 1,25 m, visibles au-dessus de la glissière
  /** Point à la distance s le long de la piste, à `extra` mètres au-delà de la glissière du côté donné (+1 gauche). */
  const beside = (s, side, extra) => {
    const sw = ((s % tr.length) + tr.length) % tr.length, c = tr.at(sw), i = Math.floor(sw / tr.ds) % tr.n;
    const wall = side > 0 ? tr.wallL[i] : tr.wallR[i];
    if (wall > 1e8) return null;
    const n = tr.nrm(i), u = side * (wall + extra);
    const x = c[0] + n[0] * u, z = c[1] + n[1] * u;
    world.ground(x, z, g);
    return { x, y: g.h, z, heading: c[3], i, s: sw };
  };

  // piles de pneus derrière la glissière, à l'extérieur des virages serrés
  for (let s = 0; s < tr.length; s += 0.66) {
    const i = Math.floor(s / tr.ds) % tr.n, k = tr.curv[i];
    if (Math.abs(k) < 1 / 90) continue;
    const a = beside(s, k < 0 ? 1 : -1, 0.5);
    if (a) put('tyre', a.s, a.x, a.y, a.z, rnd() * 6.28);
  }
  // murets béton (mur des stands) : juste devant la glissière
  for (const [s0, s1, side] of T.concrete) for (let s = s0; s < s1; s += 1.57) {
    const a = beside(s, side, 0.2);
    if (a) put('concrete', a.s, a.x, a.y - 0.03, a.z, a.heading + Math.PI / 2);
  }
  // grillage de sécurité aux endroits du public
  for (const [s0, s1, side] of T.fences) for (let s = s0; s < s1; s += 4) {
    const a = beside(s + 2, side, 1.35), b = beside(s, side, 1.35);
    if (!a || !b) continue;
    put('wire', a.s, a.x, a.y, a.z, a.heading + Math.PI / 2);
    put('post', b.s, b.x, b.y, b.z, b.heading);
  }
  const meshOf = { tyre: parts.tyres[0], concrete: parts.barrier[0], wire: parts.fence.find((m) => m.name === 'wire'), post: parts.fence.find((m) => m.name === 'post') };
  for (const [key, list] of buckets) {
    const type = key.split('|')[0], part = meshOf[type];
    const mesh = new THREE.InstancedMesh(part.geo, part.mat, list.length);
    list.forEach((m, k) => mesh.setMatrixAt(k, m));
    if (type === 'tyre') {   // peinture par groupes : noir, blanc, noir, rouge (la texture est sombre, d'où les facteurs > 1)
      const paint = [new THREE.Color(1, 1, 1), new THREE.Color(7, 7, 7), new THREE.Color(1, 1, 1), new THREE.Color(8, 0.9, 0.6)];
      list.forEach((m, k) => mesh.setColorAt(k, paint[Math.floor(k / 5) % 4]));
    }
    mesh.computeBoundingSphere();
    mesh.castShadow = type === 'concrete'; mesh.receiveShadow = false;
    group.add(mesh);
    near.push({ mesh, x: mesh.boundingSphere.center.x, z: mesh.boundingSphere.center.z, range: RANGE[type] + SECTOR / 2 });
  }

  // campings (caravanes en rangées) et grande roue, aux emplacements réservés par le monde
  let lamps = null;
  for (const site of world.sites) {
    if (site.kind === 'camp') {
      const spots = [];
      for (let row = -1; row <= 1; row++) for (let col = -2; col <= 2; col++) {
        if (rnd() < 0.2) continue;
        const dx = col * 9.5 + (rnd() - 0.5) * 2.5, dz = row * 11 + (rnd() - 0.5) * 2.5;
        const c = Math.cos(site.heading), s = Math.sin(site.heading);
        const x = site.x + dx * c + dz * s, z = site.z - dx * s + dz * c;
        world.ground(x, z, g);
        q.setFromAxisAngle(up, site.heading + (rnd() < 0.5 ? 0 : Math.PI) + (rnd() - 0.5) * 0.35);
        spots.push(new THREE.Matrix4().compose(p.set(x, g.h, z), q, one));
      }
      for (const part of parts.caravan) {
        const mesh = new THREE.InstancedMesh(part.geo, part.mat, spots.length);
        spots.forEach((m, k) => mesh.setMatrixAt(k, m));
        mesh.computeBoundingSphere(); group.add(mesh);
        near.push({ mesh, x: site.x, z: site.z, range: 700 });
      }
    } else if (site.kind === 'ferris') {
      world.ground(site.x, site.z, g);
      const wheel = new THREE.Group();
      wheel.position.set(site.x, g.h, site.z); wheel.rotation.y = site.heading + Math.PI / 2;
      for (const part of parts.ferris) wheel.add(new THREE.Mesh(part.geo, part.mat));
      lamps = ferrisLamps(); wheel.add(lamps); group.add(wheel);
    }
  }

  let last = null;
  return {
    update(cam, night) {
      if (lamps) { const k = smoothstep(0.2, 0.7, night); lamps.material.opacity = k; lamps.visible = k > 0.01; }
      if (last && Math.hypot(cam.x - last.x, cam.z - last.z) < 8) return;
      last = { x: cam.x, z: cam.z };
      for (const e of near) e.mesh.visible = Math.hypot(cam.x - e.x, cam.z - e.z) < e.range;
    },
  };
}
