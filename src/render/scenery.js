// Décor : arbres instanciés (par blocs), mer, portique de départ, tribunes, panneaux, stands.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD } from '../sim/terrain.js';
import { mulberry32, clamp } from '../util.js';

// ---------- géométries d'arbres (vertex colors) -------------------------------------------------------------------
function colorize(geo, fn) {
  const p = geo.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const col = fn(p.getX(i), p.getY(i), p.getZ(i), i); c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2]; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
export { Foliage as Trees } from './foliage.js';

// ---------- mer ------------------------------------------------------------------------------------------------------------------
export function makeWater(scene, envIntensity = 1) {
  const N = 512, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * Math.PI * 2, v = y / N * Math.PI * 2;
    // hauteur = somme de sinus périodiques ; normale par différences
    const hf = (a, b) => Math.sin(a * 3 + b * 2) * 0.5 + Math.sin(a * 5 - b * 4 + 1.3) * 0.3 + Math.sin(a * 9 + b * 7 + 2.1) * 0.18 + Math.sin(a * 17 - b * 13) * 0.08;
    const e = 0.02;
    const dx = (hf(u + e, v) - hf(u - e, v)) / (2 * e), dy = (hf(u, v + e) - hf(u, v - e)) / (2 * e);
    const l = Math.hypot(dx * 0.12, dy * 0.12, 1);
    const i = (y * N + x) * 4;
    data[i] = Math.round((-dx * 0.12 / l * 0.5 + 0.5) * 255); data[i + 1] = Math.round((-dy * 0.12 / l * 0.5 + 0.5) * 255); data[i + 2] = Math.round((1 / l * 0.5 + 0.5) * 255); data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.needsUpdate = true; tex.repeat.set(560, 560); tex.anisotropy = 8;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.02, 0.1, 0.13), roughness: 0.05, metalness: 0.0, normalMap: tex, normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 0.55 * envIntensity });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), mat);
  mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.0; mesh.renderOrder = -1;
  scene.add(mesh);
  mesh.userData.update = (t) => { tex.offset.set(t * 0.0021, t * 0.0013); };
  return mesh;
}
