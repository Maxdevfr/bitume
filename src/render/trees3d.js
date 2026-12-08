// Arbres proches en vraie 3D (assets/models/trees.glb, fabriqué par tools/import_trees.mjs) ; au-delà, les cartes de foliage.js.
// Le relais se fait sur une bande de quelques mètres par un tramage complémentaire (pas de transparence à trier, pas de saut).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MAX = 360, BAND = 5, STEP = 5;
// case de l'atlas → [espèce, angle sous lequel la case a été rendue]
export const MESH_OF = { coniferA: ['fir', 0], coniferB: ['fir', 2.1], coniferC: ['pine', 0.4], coniferD: ['pine', 2.5], broadA: ['oak', 0], broadB: ['ash', 0.3], broadC: ['oak', 2.1] };

// fondu partagé avec les cartes : 0 = arbre 3D, 1 = carte
export const FADE_VERTEX = `
uniform vec3 uCam; uniform float uNear; varying float vFade;
float treeFade() { return smoothstep(uNear - ${BAND}.0, uNear + ${BAND}.0, distance(instanceMatrix[3].xz, uCam.xz)); }`;
export const FADE_NOISE = `
varying float vFade;
float dither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }`;

export class Trees3D {
  constructor(scene, uniforms) {
    this.scene = scene; this.u = uniforms;   // { uCam, uNear, uTime }
    this.species = {}; this.rmax = 70; this.cap = 90; this.shadows = false;
    this.last = new THREE.Vector3(1e9, 0, 1e9); this.dirty = true; this.list = [];
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3(); this._up = new THREE.Vector3(0, 1, 0); this._c = new THREE.Color();
  }

  _material(map, leaves) {
    const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.92, metalness: 0, ...(leaves ? { alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide } : {}) });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;${FADE_VERTEX}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vFade = treeFade();
float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.11;
transformed.x += sin(uTime * 1.2 + ph) * position.y * position.y * 0.035;
transformed.z += cos(uTime * 0.9 + ph * 1.3) * position.y * position.y * 0.025;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>${FADE_NOISE}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (dither() < vFade) discard;');
      if (leaves) sh.fragmentShader = sh.fragmentShader
        // mêmes normales « volumétriques » des deux côtés d'une feuille, et opacité compensée avec la distance
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
        .replace('#include <map_fragment>', `#include <map_fragment>
vec2 tx = vMapUv * 1024.0, ddx = dFdx(tx), ddy = dFdy(tx);
diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.18 * max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))))));`);
    };
    mat.customProgramCacheKey = () => (leaves ? 'arbre-feuilles' : 'arbre-tronc');
    return mat;
  }

  async load(url = 'assets/models/trees.glb') {
    const gltf = await new GLTFLoader().loadAsync(url);
    let leafMat = null, leafDepth = null;
    for (const id of ['oak', 'ash', 'fir', 'pine']) {
      const meshes = [];
      for (const part of ['wood', 'leaves']) {
        const src = gltf.scene.getObjectByName(`${id}_${part}`);
        const leaves = part === 'leaves', map = src.material.map;
        map.anisotropy = 4;
        let mat = leaves ? leafMat : null;
        if (!mat) { mat = this._material(map, leaves); if (leaves) { leafMat = mat; leafDepth = new THREE.MeshDepthMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide }); } }
        const inst = new THREE.InstancedMesh(src.geometry, mat, MAX);
        for (let i = 0; i < MAX; i++) { inst.setMatrixAt(i, this._m.identity()); inst.setColorAt(i, this._c.setRGB(1, 1, 1)); }
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); inst.instanceColor.setUsage(THREE.DynamicDrawUsage);
        inst.count = 0; inst.frustumCulled = false; inst.castShadow = this.shadows; inst.receiveShadow = false;
        if (leaves) inst.customDepthMaterial = leafDepth;
        this.scene.add(inst); meshes.push(inst);
      }
      this.species[id] = meshes;
    }
    this.dirty = true;
  }

  /** Préréglage graphique : rayon maximal, nombre maximal d'arbres en 3D, ombres. */
  setQuality([radius, count], shadows) {
    this.rmax = radius; this.cap = Math.min(count, MAX); this.shadows = shadows && radius >= 90; this.dirty = true;   // ombres des arbres 3D : Haut et Ultra seulement
    for (const meshes of Object.values(this.species)) for (const m of meshes) m.castShadow = this.shadows;
  }

  /** `chunks` : blocs de foliage.js, chacun avec la liste de ses arbres. */
  update(cam, chunks) {
    this.u.uCam.value.copy(cam);
    if (!this.species.oak) return;
    // direction du regard : les arbres derrière la caméra ne sont pas dessinés
    let fx = 0, fz = 0;
    if (this.camera) { const e = this.camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1; fx = -e[8] / l; fz = -e[10] / l; }
    if (!this.dirty && Math.hypot(cam.x - this.last.x, cam.z - this.last.z) < STEP && fx * this.fx + fz * this.fz > 0.985) return;
    this.dirty = false; this.last.copy(cam); this.fx = fx; this.fz = fz;
    const reach = this.rmax + BAND + STEP, list = this.list; list.length = 0;
    for (const grp of chunks.values()) {
      const trees = grp.userData.trees;
      if (!trees || Math.hypot(grp.userData.mx - cam.x, grp.userData.mz - cam.z) > reach + 115) continue;
      for (const t of trees) { const d = Math.hypot(t.x - cam.x, t.z - cam.z); if (d < reach) { t.d = d; list.push(t); } }
    }
    // trop d'arbres : le rayon se resserre pour tenir dans le budget (les cartes prennent le relais plus tôt)
    let near = this.rmax;
    list.sort((a, b) => a.d - b.d);   // du plus proche au plus lointain : les pixels cachés sont rejetés avant d'être calculés
    if (list.length > this.cap) { near = Math.min(near, list[this.cap].d - BAND - STEP); list.length = this.cap; }
    this.u.uNear.value = near;
    this.u.uShadowNear.value = this.shadows ? near : -100;   // sinon les cartes gardent leurs ombres près de la voiture
    const n = { oak: 0, ash: 0, fir: 0, pine: 0 };
    for (const t of list) {
      // hors champ (derrière, à plus de 25 m) : ni l'arbre 3D ni sa carte ne seraient visibles
      if (t.d > 25 && (t.x - cam.x) * fx + (t.z - cam.z) * fz < -0.2 * t.d) continue;
      const [id, yaw] = MESH_OF[t.tile], i = n[id]++;
      this._q.setFromAxisAngle(this._up, t.rot + yaw); this._s.set(t.wide, t.h, t.wide); this._p.set(t.x, t.y, t.z);
      this._m.compose(this._p, this._q, this._s); this._c.setRGB(t.tint, t.tint * (0.96 + ((t.rot * 11.7) % 1) * 0.08), t.tint * 0.95);
      for (const m of this.species[id]) { m.setMatrixAt(i, this._m); m.setColorAt(i, this._c); }
    }
    for (const [id, meshes] of Object.entries(this.species)) for (const m of meshes) { m.count = n[id]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  }
}
