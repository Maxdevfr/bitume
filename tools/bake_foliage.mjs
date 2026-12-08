// Fabrique l'atlas de végétation (assets/textures/foliage.png) en photographiant des modèles 3D Poly Haven (CC0).
// Le jeu n'affiche que ces images sur des cartes croisées : le réalisme d'un scan 3D pour le coût d'un rectangle.
// Usage : SRC=<dossier des modèles gltf 1k, un sous-dossier par modèle> node tools/bake_foliage.mjs
// Dépendance (non fournie avec le jeu) : puppeteer-core + un Chromium installé.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = path.resolve(process.env.SRC || path.join(ROOT, 'tools/sources'));
const ATLAS = 2048;
// Chaque case superpose plusieurs prises (« couches » : modèle, nœud, angle, décalage horizontal, échelle) pour un feuillage touffu.
const L = (model, node, yaw = 0, dx = 0, scale = 1) => ({ model, node, yaw, dx, scale });
const fir = (v, yaw) => [L('fir_sapling_medium', `fir_sapling_medium_${v}_LOD0`, yaw + 2.2, 0.02, 0.95), L('fir_sapling_medium', `fir_sapling_medium_${v}_LOD0`, yaw + 4.1, -0.03, 0.9), L('fir_sapling_medium', `fir_sapling_medium_${v}_LOD0`, yaw)];
const pine = (v, yaw) => [L('pine_sapling_small', `pine_sapling_small_${v}`, yaw + 2.0, 0.04, 0.9), L('pine_sapling_small', `pine_sapling_small_${v}`, yaw + 4.0, -0.04, 0.82), L('pine_sapling_small', `pine_sapling_small_${v}`, yaw)];
const clump = (model, nodes, n, spread, seed) => Array.from({ length: n }, (_, i) => {
  const r = (k) => ((Math.sin(seed * 91.7 + i * 37.3 + k * 13.1) * 43758.5453) % 1 + 1) % 1;
  return L(model, nodes[i % nodes.length], r(1) * 6.28, (r(2) - 0.5) * spread, 0.62 + 0.38 * r(3));
});
const sh2 = ['shrub_02_a', 'shrub_02_b', 'shrub_02_c', 'shrub_02_d'], gr = ['grass_medium_02_a', 'grass_medium_02_b', 'grass_medium_02_c', 'grass_medium_02_d', 'grass_medium_02_e'];
// [nom, x, y, largeur, hauteur, couches, luminosité visée 0-255]
const CELLS = [
  ['coniferA', 0, 0, 384, 1024, fir('a', 0), 66],
  ['coniferB', 384, 0, 384, 1024, fir('b', 1.9), 74],
  ['coniferC', 768, 0, 384, 1024, pine('a', 0.4), 80],
  ['coniferD', 1152, 0, 384, 1024, fir('c', 0.8), 62],
  ['bushA', 1536, 0, 512, 512, clump('shrub_02', sh2, 16, 0.62, 1), 80],
  ['bushB', 1536, 512, 512, 512, clump('shrub_02', sh2, 16, 0.62, 2), 96],
  ['broadA', 0, 1024, 682, 768, [L('island_tree_02', 'island_tree_02_LOD0', 2.9, 0.03, 0.94), L('island_tree_02', 'island_tree_02_LOD0', 0)], 84],
  ['broadB', 682, 1024, 682, 768, [L('tree_small_02', 'tree_small_02_LOD0', 2.4, -0.03, 0.93), L('tree_small_02', 'tree_small_02_LOD0', 0.3)], 94],
  // même prise que broadA (un second angle donnait deux troncs côte à côte) ; dans l'atlas livré la case est en plus retournée
  ['broadC', 1364, 1024, 682, 768, [L('island_tree_02', 'island_tree_02_LOD0', 2.9, 0.03, 0.94), L('island_tree_02', 'island_tree_02_LOD0', 0)], 74],
  ['bushC', 0, 1792, 512, 256, clump('shrub_04', ['shrub_04'], 7, 0.5, 3), 80],
  ['bushD', 512, 1792, 512, 256, clump('shrub_02', sh2, 14, 0.7, 4), 108],
  ['grassA', 1024, 1792, 512, 256, clump('grass_medium_02', gr, 14, 0.72, 5), 98],
  ['grassB', 1536, 1792, 512, 256, clump('grass_medium_02', gr, 14, 0.72, 6), 112],
];

const PAGE = `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const R = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; R.setClearColor(0x000000, 0);
const loaded = new Map();
window.bake = async (model, nodeName, yaw, w, h) => {
  if (!loaded.has(model)) loaded.set(model, await new GLTFLoader().loadAsync('/m/' + model + '/' + model + '.gltf'));
  const node = loaded.get(model).scene.getObjectByName(nodeName);
  if (!node) throw new Error('nœud absent ' + nodeName);
  const obj = node.clone(true); obj.position.set(0, 0, 0);
  const pivot = new THREE.Group(); pivot.add(obj); pivot.rotation.y = yaw;
  obj.traverse((o) => { if (!o.isMesh) return; const m = o.material; if (m.transparent || m.alphaTest > 0) { m.transparent = false; m.alphaTest = 0.4; m.depthWrite = true; } m.side = THREE.DoubleSide; m.metalness = 0; m.roughness = 1; o.castShadow = o.receiveShadow = true; });
  const scene = new THREE.Scene(); scene.add(pivot);
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot, true), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  scene.add(new THREE.HemisphereLight(0xeaf2ff, 0x5a5a3a, 2.4));
  const sun = new THREE.DirectionalLight(0xfff2df, 2.6);
  const d = s.length();
  sun.position.set(c.x - d * 0.5, c.y + d * 0.8, c.z + d * 0.7); sun.target.position.copy(c); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -d * 0.6, right: d * 0.6, top: d * 0.6, bottom: -d * 0.6, near: 0.01, far: d * 3 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.bias = -0.0006;
  scene.add(sun, sun.target);
  const cam = new THREE.OrthographicCamera(-s.x / 2, s.x / 2, s.y / 2, -s.y / 2, 0.01, d * 6);
  cam.position.set(c.x, c.y, c.z + d * 2); cam.lookAt(c);
  const W = w * 2, H = h * 2; R.setSize(W, H, false); R.render(scene, cam);
  return { url: R.domElement.toDataURL('image/png'), aspect: s.x / s.y };
};
window.compose = async (shots, size) => {
  const out = document.createElement('canvas'); out.width = out.height = size;
  const og = out.getContext('2d', { willReadFrequently: true });
  const img = og.createImageData(size, size);
  for (const [x0, y0, w, h, target, layers] of shots) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    for (const l of layers) { const im = new Image(); im.src = l.url; await im.decode(); const lw = w * l.scale * (layers.length > 5 ? 0.62 : 1), lh = h * l.scale; g.drawImage(im, (w - lw) / 2 + l.dx * w, h - lh, lw, lh); }
    const d = g.getImageData(0, 0, w, h).data;
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 160) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++; }
    const mean = [sr / n, sg / n, sb / n], k = target / (0.3 * mean[0] + 0.59 * mean[1] + 0.11 * mean[2]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, o = ((y0 + y) * size + x0 + x) * 4;
      // marge transparente de 2 px (pas de bavure d'une case sur l'autre dans les mipmaps) ; sous le seuil : couleur moyenne (pas de liseré sombre)
      const edge = x < 2 || y < 2 || x >= w - 2 || y >= h - 2, a = edge ? 0 : d[i + 3];
      for (let c = 0; c < 3; c++) img.data[o + c] = Math.min(255, (a > 24 ? d[i + c] : mean[c]) * k);
      img.data[o + 3] = a;
    }
  }
  // PNG sans pré-multiplication : passage par un canevas WebGL, qui conserve la couleur des pixels transparents
  const gl = document.createElement('canvas'); gl.width = gl.height = size;
  const T = new THREE.WebGLRenderer({ canvas: gl, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  const tex = new THREE.DataTexture(new Uint8Array(img.data.buffer), size, size); tex.flipY = true; tex.needsUpdate = true;
  const sc = new THREE.Scene(); sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { t: { value: tex } }, blending: THREE.NoBlending, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'uniform sampler2D t; varying vec2 v; void main(){ gl_FragColor = texture2D(t, v); }' })));
  T.render(sc, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  return gl.toDataURL('image/png');
};
window.ready = true;
</script>`;

const types = { '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') { res.setHeader('content-type', 'text/html'); return res.end(PAGE); }
  const [base, rel] = url.startsWith('/vendor/') ? [path.join(ROOT, 'vendor'), url.slice(8)] : url.startsWith('/m/') ? [SRC, url.slice(3)] : [null, null];
  const file = base && path.join(base, rel);
  if (!file || !file.startsWith(base + path.sep)) { res.statusCode = 404; return res.end(); }
  try { statSync(file); } catch { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream'); createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium-browser', headless: 'new', args: ['--ignore-gpu-blocklist'], protocolTimeout: 600000 });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('page', e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.ready, { timeout: 60000 });
const shots = [], aspects = {};
for (const [name, x, y, w, h, layers, target] of CELLS) {
  const done = []; let aspect = 0;
  for (const l of layers) {
    const r = await page.evaluate((...a) => window.bake(...a), l.model, l.node, l.yaw, w, h);
    done.push({ url: r.url, dx: l.dx, scale: l.scale }); aspect = r.aspect;
  }
  shots.push([x, y, w, h, target, done]); aspects[name] = +aspect.toFixed(3);
  console.log(name, 'ok');
}
const png = await page.evaluate((s, n) => window.compose(s, n), shots, ATLAS);
writeFileSync(path.join(ROOT, 'assets/textures/foliage.png'), Buffer.from(png.split(',')[1], 'base64'));
console.log('largeur / hauteur par case :', JSON.stringify(aspects));
await browser.close(); server.close();
