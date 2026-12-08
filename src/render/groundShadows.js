// Ombres au sol pour le préréglage Bas (sans cartes d'ombres temps réel) : une petite image vue de dessus, couvrant
// 360 m autour de la caméra, où l'on dessine les ombres des arbres (silhouette de leur feuillage couchée à l'opposé du
// soleil), des tribunes, des stands et des glissières. Elle n'est redessinée que tous les 40 m ; le terrain et la route
// n'ont qu'une lecture de texture à faire.
import * as THREE from 'three';
import { TILES } from './foliage.js';

const SIZE = 360, RES = 1024, STEP = 40, MAXT = 2500;

export const shadowUniforms = () => ({ tShadow: { value: null }, uShadowBox: { value: new THREE.Vector4(0, 0, 1 / SIZE, 0) } });

/** Ajoute la lecture des ombres à un matériau de sol (après son propre onBeforeCompile). */
export function receiveGroundShadows(material, uniforms) {
  const base = material.onBeforeCompile;
  material.onBeforeCompile = (sh, r) => {
    base.call(material, sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGroundXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGroundXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tShadow; uniform vec4 uShadowBox; varying vec2 vGroundXZ;')
      .replace('#include <opaque_fragment>', `{
  vec2 su = (vGroundXZ - uShadowBox.xy) * uShadowBox.z;
  vec2 edge = smoothstep(vec2(0.5), vec2(0.4), abs(su - 0.5));
  float sh = texture2D(tShadow, su).r * edge.x * edge.y * uShadowBox.w;
  outgoingLight *= mix(vec3(1.0), vec3(0.3, 0.38, 0.56), sh);   // à l'ombre : plus sombre et un peu bleuté (lumière du ciel)
}
#include <opaque_fragment>`);
  };
}

const VERT = `
uniform vec2 uOrigin;
vec4 onMap(vec2 xz) { return vec4((xz - uOrigin) * ${(2 / SIZE).toFixed(8)} - 1.0, 0.0, 1.0); }`;
const mapMaterial = (o) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide, ...o });

export class GroundShadows {
  constructor(world, foliage, uniforms) {
    this.world = world; this.foliage = foliage; this.u = uniforms;
    this.rt = new THREE.WebGLRenderTarget(RES, RES, { depthBuffer: false });
    uniforms.tShadow.value = this.rt.texture;
    this.scene = new THREE.Scene(); this.cam = new THREE.Camera();
    this.origin = new THREE.Vector2(); this.center = new THREE.Vector2(1e9, 1e9); this.sun = new THREE.Vector3(); this.chunks = -1;
    this.enabled = true;

    // arbres : un quadrilatère couché au sol ; a = (x, z, demi-largeur, longueur), tile = case de l'atlas
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(MAXT * 4), 4);
    this.tile = new THREE.InstancedBufferAttribute(new Float32Array(MAXT * 4), 4);
    quad.setAttribute('a', this.a); quad.setAttribute('tile', this.tile);
    this.treeGeo = quad;
    this.dir = { value: new THREE.Vector2(0, 1) };
    const uOrigin = { value: this.origin };
    this.trees = new THREE.Mesh(quad, mapMaterial({
      uniforms: { uOrigin, uDir: this.dir, map: { value: foliage.atlas } },
      vertexShader: `attribute vec4 a; attribute vec4 tile; uniform vec2 uDir; varying vec2 vUv; ${VERT}
void main() { vec2 side = vec2(-uDir.y, uDir.x); vUv = tile.xy + vec2(position.x * 0.5 + 0.5, 1.0 - position.y) * tile.zw;
  gl_Position = onMap(a.xy + side * position.x * a.z + uDir * position.y * a.w); }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(map, vUv, 1.0).a * 0.92); }`,
    }));
    // houppiers : tache douce autour du pied (lumière du ciel masquée par le feuillage)
    const blob = quad.clone(); blob.setAttribute('a', this.a);
    this.blobGeo = blob;
    this.blobs = new THREE.Mesh(blob, mapMaterial({
      uniforms: { uOrigin, uDir: this.dir },
      vertexShader: `attribute vec4 a; uniform vec2 uDir; varying vec2 vP; ${VERT}
void main() { vP = vec2(position.x, position.y * 2.0 - 1.0); gl_Position = onMap(a.xy + uDir * a.z * 0.35 + vP * a.z * 0.95); }`,
      fragmentShader: `varying vec2 vP; void main() { gl_FragColor = vec4(0.62 * smoothstep(1.0, 0.25, length(vP))); }`,
    }));
    // bâtiments et glissières : polygones pleins
    this.polyGeo = new THREE.BufferGeometry();
    this.polys = new THREE.Mesh(this.polyGeo, mapMaterial({
      uniforms: { uOrigin }, vertexShader: `attribute float k; varying float vK; ${VERT}\nvoid main() { vK = k; gl_Position = onMap(position.xy); }`,
      fragmentShader: `varying float vK; void main() { gl_FragColor = vec4(vK); }`,
    }));
    for (const m of [this.blobs, this.trees, this.polys]) { m.frustumCulled = false; this.scene.add(m); }
  }

  /** `dir` : unité au sol à l'opposé du soleil ; `reach` : longueur d'ombre par mètre de hauteur. */
  _casters(dx, dz, reach) {
    const pos = [], k = [], x0 = this.origin.x, z0 = this.origin.y;
    const tri = (a, b, c, v) => { pos.push(a[0], a[1], 0, b[0], b[1], 0, c[0], c[1], 0); k.push(v, v, v); };
    // boîtes (tribunes, stands) : empreinte, empreinte décalée par la hauteur, et les flancs qui les relient
    const pads = this.world._pads || [];
    pads.forEach((p, i) => {
      if (Math.abs(p.x - x0 - SIZE / 2) > SIZE || Math.abs(p.z - z0 - SIZE / 2) > SIZE) return;
      const half = i === 0 ? 78 : p.halfLen - 3, b0 = i === 0 ? -9 : 0, b1 = i === 0 ? 8 : 15, h = i === 0 ? 8.6 : 10;
      const base = [[-half, b0], [half, b0], [half, b1], [-half, b1]].map(([a, b]) => [p.x + p.tx * a + p.nx * b, p.z + p.tz * a + p.nz * b]);
      const top = base.map(([x, z]) => [x + dx * h * reach, z + dz * h * reach]);
      for (const q of [base, top]) { tri(q[0], q[1], q[2], 0.9); tri(q[0], q[2], q[3], 0.9); }
      for (let e = 0; e < 4; e++) { const f = (e + 1) % 4; tri(base[e], base[f], top[f], 0.9); tri(base[e], top[f], top[e], 0.9); }
    });
    // glissières
    const tr = this.world.track, cx = x0 + SIZE / 2, cz = z0 + SIZE / 2, lean = 0.85 * reach;
    for (let i = 0; i < tr.n; i += 3) {
      const j = (i + 3) % tr.n;
      if (Math.abs(tr.x[i] - cx) > SIZE / 2 + 20 || Math.abs(tr.z[i] - cz) > SIZE / 2 + 20) continue;
      for (const [side, wall] of [[1, tr.wallL], [-1, tr.wallR]]) {
        if (wall[i] > 1e8 || wall[j] > 1e8) continue;
        const ni = tr.nrm(i).slice(), nj = tr.nrm(j);
        const a = [tr.x[i] + ni[0] * side * wall[i], tr.z[i] + ni[1] * side * wall[i]], b = [tr.x[j] + nj[0] * side * wall[j], tr.z[j] + nj[1] * side * wall[j]];
        const c = [b[0] + dx * lean, b[1] + dz * lean], d = [a[0] + dx * lean, a[1] + dz * lean];
        tri(a, b, c, 0.7); tri(a, c, d, 0.7);
      }
    }
    this.polyGeo.dispose();
    this.polyGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.polyGeo.setAttribute('k', new THREE.Float32BufferAttribute(k, 1));
  }

  update(renderer, camera, atmosphere) {
    const day = this.enabled ? (atmosphere.day ?? 1) * Math.max(0, 1 - (atmosphere.gray ?? 0) * 1.3) : 0;
    this.u.uShadowBox.value.w = Math.min(1, day);
    if (day <= 0.01 || !this.foliage.atlas.image) return;
    const e = camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
    const cx = camera.position.x - e[8] / l * 100, cz = camera.position.z - e[10] / l * 100;   // fenêtre surtout devant
    const L = atmosphere.sunDir, size = this.foliage.chunks.size;
    if (Math.hypot(cx - this.center.x, cz - this.center.y) < STEP && L.dot(this.sun) > 0.9995 && size === this.chunks) return;
    this.center.set(cx, cz); this.sun.copy(L); this.chunks = size;
    // calage sur la grille de texels : les ombres ne « rampent » pas quand la fenêtre se déplace
    const texel = SIZE / RES;
    this.origin.set(Math.round((cx - SIZE / 2) / texel) * texel, Math.round((cz - SIZE / 2) / texel) * texel);
    this.u.uShadowBox.value.x = this.origin.x; this.u.uShadowBox.value.y = this.origin.y;
    const flat = Math.hypot(L.x, L.z) || 1, dx = -L.x / flat, dz = -L.z / flat, reach = Math.min(2.2, flat / Math.max(0.12, L.y));
    this.dir.value.set(dx, dz);
    let n = 0;
    for (const grp of this.foliage.chunks.values()) {
      if (!grp.userData.trees || Math.abs(grp.userData.mx - cx) > SIZE / 2 + 110 || Math.abs(grp.userData.mz - cz) > SIZE / 2 + 110) continue;
      for (const t of grp.userData.trees) {
        if (n >= MAXT || Math.abs(t.x - cx) > SIZE / 2 || Math.abs(t.z - cz) > SIZE / 2) continue;
        const [x, y, w, h, aspect] = TILES[t.tile];
        this.a.array.set([t.x, t.z, t.wide * aspect * 0.5, t.h * reach], n * 4);
        this.tile.array.set([x / 2048, y / 2048, w / 2048, h / 2048], n * 4);
        n++;
      }
    }
    this.a.needsUpdate = this.tile.needsUpdate = true;
    this.treeGeo.instanceCount = this.blobGeo.instanceCount = n;
    this._casters(dx, dz, reach);
    const prev = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), color = renderer.getClearColor(this._color || (this._color = new THREE.Color()));
    renderer.setRenderTarget(this.rt); renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prev); renderer.setClearColor(color, alpha);
  }
}
