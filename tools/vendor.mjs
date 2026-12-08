// Copie three.js (build + add-ons utilisés) dans vendor/three, en suivant les imports relatifs.
// Usage : node tools/vendor.mjs <chemin vers node_modules/three>
import { readFileSync, writeFileSync, mkdirSync, existsSync, cpSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = resolve(process.argv[2] || 'node_modules/three');
const here = dirname(fileURLToPath(import.meta.url));
const dst = resolve(here, '..', 'vendor', 'three');

const entries = [
  'build/three.module.js',
  'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/loaders/DRACOLoader.js',
  'examples/jsm/utils/BufferGeometryUtils.js',
  'examples/jsm/postprocessing/EffectComposer.js',
  'examples/jsm/postprocessing/RenderPass.js',
  'examples/jsm/postprocessing/ShaderPass.js',
  'examples/jsm/postprocessing/UnrealBloomPass.js',
  'examples/jsm/postprocessing/OutputPass.js',
  'examples/jsm/objects/Sky.js',
  'examples/jsm/environments/RoomEnvironment.js',
  'examples/jsm/libs/meshopt_decoder.module.js',
];
const extraDirs = ['examples/jsm/libs/draco/gltf'];

const done = new Set();
function copyFile(rel) {
  if (done.has(rel)) return;
  done.add(rel);
  const from = join(src, rel);
  if (!existsSync(from)) { console.warn('manquant :', rel); return; }
  const to = join(dst, rel);
  mkdirSync(dirname(to), { recursive: true });
  const text = readFileSync(from, 'utf8');
  writeFileSync(to, text);
  // imports relatifs (import ... from './x.js' / export ... from '../x.js')
  const re = /(?:from|import)\s*['"](\.{1,2}\/[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(text))) {
    const target = relative(src, resolve(dirname(from), m[1]));
    copyFile(target);
  }
}
for (const e of entries) copyFile(e);
for (const d of extraDirs) cpSync(join(src, d), join(dst, d), { recursive: true });
cpSync(join(src, 'LICENSE'), join(dst, 'LICENSE'));
const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
writeFileSync(join(dst, 'VERSION'), pkg.version + '\n');
console.log('three', pkg.version, '→', done.size, 'fichiers + draco');
