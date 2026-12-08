// Géométrie de la route, des kerbs et des glissières : générée à partir de la même spline et du même sol que la physique.
import * as THREE from 'three';
import { SURF } from '../sim/vehicle.js';

const CHUNK = 220; // échantillons par tronçon de route (≈ 440 m)

/** Rayures de vibreur : texture nette (les rayures de 1 m sont plus courtes que le pas de maillage de 2 m, donc pas de couleurs par sommet). */
function kerbTexture() {
  const W = 64, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#c4160f'; g.fillRect(0, 0, W, H / 2);
  g.fillStyle = '#ecebe6'; g.fillRect(0, H / 2, W, H / 2);
  // usure : variation lente, statique
  for (let i = 0; i < 260; i++) { const x = Math.random() * W, y = Math.random() * H, r = 1 + Math.random() * 3; g.fillStyle = `rgba(${Math.random() < 0.5 ? '30,20,20' : '255,255,255'},${0.05 + Math.random() * 0.08})`; g.fillRect(x, y, r, r * 0.6); }
  // arête extérieure plus sombre (bord du vibreur) et fines séparations
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(W - 4, 0, 4, H);
  g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, 0, W, 2); g.fillRect(0, H / 2 - 1, W, 2);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

/** Profil en travers de la gomme (bande large + deux traces de roues) : texture 1D, multipliée sur l'asphalte. */
function rubberMaterial() {
  const W = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = 2;
  const g = cv.getContext('2d'), im = g.createImageData(W, 2);
  for (let x = 0; x < W; x++) {
    const d = (x / (W - 1) * 2 - 1) * 1.7, ar = Math.abs(d);
    const band = Math.max(0, 1 - ar / 1.7) ** 1.5, trk = Math.exp(-(((ar - 0.8) / 0.3) ** 2));
    const p = Math.min(1, 0.55 * band + 0.55 * trk) * Math.min(1, (1.7 - ar) / 0.5), v = Math.round(255 * (1 - 0.34 * p));
    for (let y = 0; y < 2; y++) { const k = (y * W + x) * 4; im.data[k] = im.data[k + 1] = im.data[k + 2] = v; im.data[k + 3] = 255; }
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  const m = new THREE.MeshBasicMaterial({ map: t, vertexColors: true, transparent: true, blending: THREE.MultiplyBlending, premultipliedAlpha: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  // le brouillard doit estomper le ruban vers le BLANC (neutre pour une multiplication), pas vers la couleur du brouillard
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', '#ifdef USE_FOG\n float fogF = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );\n gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 1.0 ), fogF );\n #endif'); };
  return m;
}

export function buildRoad(world, roadMat, racingLine) {
  const tr = world.track, N = tr.n;
  // ligne de course (décalage latéral, + à gauche) et intensité de la gomme : forte en virage et dans les zones de freinage qui précèdent
  const racingOff = racingLine && (racingLine.off || racingLine);
  const rubK = new Float32Array(N);
  if (racingLine && racingLine.curv) {
    const kc = racingLine.curv, ahead = Math.round(70 / tr.ds);
    for (let i = 0; i < N; i++) { let m = 0; for (let k = -4; k <= ahead; k++) m = Math.max(m, kc[(i + k + N) % N]); rubK[i] = 0.4 + 0.6 * Math.min(1, Math.max(0, (m - 1 / 500) / (1 / 90 - 1 / 500))); }
  } else rubK.fill(0.5);
  const group = new THREE.Group();
  const g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
  const SHOULDER = 3.2;

  const sample = (i, u, out) => {
    const nl = [tr.tz[i], -tr.tx[i]];
    const x = tr.x[i] + nl[0] * u, z = tr.z[i] + nl[1] * u;
    world.ground(x, z, g);
    out[0] = x; out[1] = g.h; out[2] = z; out[3] = g.nx; out[4] = g.ny; out[5] = g.nz;
  };

  // --- asphalte : colonnes de largeur [-(hw+S), -hw, 0, +hw, +hw+S]
  const cols = (hw) => [-(hw + SHOULDER), -hw, 0, hw, hw + SHOULDER];
  for (let c0 = 0; c0 < N; c0 += CHUNK) {
    const c1 = Math.min(c0 + CHUNK, N);
    const count = c1 - c0 + 1;
    const nc = 5;
    const pos = new Float32Array(count * nc * 3), nor = new Float32Array(count * nc * 3), uv = new Float32Array(count * nc * 2);
    const aRoad = new Float32Array(count * nc * 2), aInfo = new Float32Array(count * nc * 4);
    const tmp = [0, 0, 0, 0, 1, 0];
    for (let r = 0; r < count; r++) {
      const i = (c0 + r) % N;
      const along = (c0 + r) * tr.ds;
      const hw = tr.halfW[i];
      const us = cols(hw);
      for (let c = 0; c < nc; c++) {
        const k = r * nc + c;
        sample(i, us[c], tmp);
        pos[k * 3] = tmp[0]; pos[k * 3 + 1] = tmp[1] + 0.012; pos[k * 3 + 2] = tmp[2];
        nor[k * 3] = tmp[3]; nor[k * 3 + 1] = tmp[4]; nor[k * 3 + 2] = tmp[5];
        uv[k * 2] = us[c]; uv[k * 2 + 1] = along;
        aRoad[k * 2] = us[c]; aRoad[k * 2 + 1] = along;
        // y : position latérale de la ligne de course, w : intensité de la gomme (le motif est tracé par pixel dans le shader de la route)
        aInfo[k * 4] = hw; aInfo[k * 4 + 1] = racingOff ? racingOff[i] : 0; aInfo[k * 4 + 2] = ((c0 + r) === 0 || (c0 + r) === 1) ? 1 : 0; aInfo[k * 4 + 3] = racingOff ? rubK[i] : 0;
      }
    }
    const idx = new Uint32Array((count - 1) * (nc - 1) * 6);
    let q = 0;
    for (let r = 0; r < count - 1; r++) for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c, b = a + 1, d = a + nc, e = d + 1;
      // face vers le haut ; r croît avec s, c croît avec le décalage latéral gauche → ordre choisi pour normale +Y
      idx[q++] = a; idx[q++] = d; idx[q++] = b;
      idx[q++] = b; idx[q++] = d; idx[q++] = e;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aRoad', new THREE.BufferAttribute(aRoad, 2));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(aInfo, 4));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, roadMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // --- gomme : ruban de 3,4 m le long de la ligne de course, mélange multiplicatif (assombrit sans éclairage → très peu de calcul par pixel)
  if (racingOff) {
    const pos = [], uv = [], col = [], idx = [], o2 = [0, 0, 0, 0, 1, 0], HW = 1.7;
    for (let i = 0; i <= N; i++) {
      const ii = i % N, lim = tr.halfW[ii] - 0.5;
      for (const sd of [-1, 1]) {
        const u = Math.max(-lim, Math.min(lim, racingOff[ii] + sd * HW));
        sample(ii, u, o2); pos.push(o2[0], o2[1] + 0.017, o2[2]); uv.push(sd < 0 ? 0 : 1, 0);
        const c = 1 - 0.1 * rubK[ii]; col.push(c, c, c);
      }
      if (i > 0) { const a = (i - 1) * 2, b = a + 1, d = i * 2, e = d + 1; idx.push(a, d, b, b, d, e); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, rubberMaterial());
    m.renderOrder = 1; m.frustumCulled = false;
    group.add(m);
  }

  // --- kerbs : bandes rouges/blanches avec le profil physique
  const kPos = [], kNor = [], kUv = [], kIdx = [];
  let kv = 0;
  const KC = [0, 0.35, 0.65, 0.95, 1.3];
  for (const side of [1, 2]) {
    const sg = side === 1 ? 1 : -1;
    let prev = -1;
    for (let i = 0; i < N + 1; i++) {
      const ii = i % N;
      const has = (tr.kerb[ii] & side) !== 0;
      if (!has) { prev = -1; continue; }
      const hw = tr.halfW[ii];
      for (const d of KC) {
        sample(ii, sg * (hw + d), g.__o || (g.__o = [0, 0, 0, 0, 1, 0]));
        const o = g.__o;
        kPos.push(o[0], o[1] + 0.018, o[2]); kNor.push(o[3], o[4], o[5]); kUv.push(d / 1.3, i * tr.ds / 2.0);   // v : une période rouge + blanc = 2 m
      }
      if (prev >= 0) {
        for (let c = 0; c < 4; c++) {
          const a = prev + c, b = prev + c + 1, d = kv + c, e = kv + c + 1;
          if (sg > 0) { kIdx.push(a, d, b, b, d, e); } else { kIdx.push(a, b, d, b, e, d); }
        }
      }
      prev = kv; kv += 5;
    }
  }
  if (kv > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(kPos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(kNor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(kUv, 2));
    geo.setIndex(kIdx);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: kerbTexture(), roughness: 0.6, metalness: 0 }));
    m.receiveShadow = true;
    group.add(m);
  }

  // --- glissières : rails doubles + poteaux ; sur un circuit long, découpées en secteurs pour ne dessiner que ceux dans le champ
  const sector = tr.length > 8000 ? Math.ceil(500 / tr.ds) : N + 1;
  const railMat = new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.5 });
  const o = [0, 0, 0, 0, 1, 0];
  for (let c0 = 0; c0 < N; c0 += sector) {
  const wPos = [], wNor = [], wIdx = [];
  const postPos = [];
  let wv = 0;
  for (const side of [1, 2]) {
    const sg = side === 1 ? 1 : -1;
    const W = side === 1 ? tr.wallL : tr.wallR;
    const concrete = (world.def.trackside?.concrete || []).filter((z) => z[2] === sg);   // là, un muret béton 3D remplace la glissière
    let prev = -1;
    for (let i = c0; i <= Math.min(c0 + sector, N); i++) {
      const ii = i % N;
      if (W[ii] > 1e8 || concrete.some(([a, b]) => ii * tr.ds > a && ii * tr.ds < b)) { prev = -1; continue; }
      sample(ii, sg * W[ii], o);
      const nlx = tr.tz[ii] * sg, nlz = -tr.tx[ii] * sg; // normale sortante (vers l'extérieur de la piste)
      // 2 rails : [0.30,0.58] et [0.62,0.90]
      const hs = [0.30, 0.58, 0.62, 0.90];
      for (const hh of hs) { wPos.push(o[0], o[1] + hh, o[2]); wNor.push(-nlx, 0, -nlz); }
      if (prev >= 0) {
        for (let r = 0; r < 2; r++) {
          const a = prev + r * 2, b = a + 1, d = wv + r * 2, e = d + 1;
          if (sg > 0) wIdx.push(a, b, d, b, e, d, a, d, b, b, d, e); else wIdx.push(a, d, b, b, d, e, a, b, d, b, e, d);
        }
      }
      if (i % 2 === 0) postPos.push([o[0] + nlx * 0.06, o[1], o[2] + nlz * 0.06, Math.atan2(tr.tx[ii], tr.tz[ii])]);
      prev = wv; wv += 4;
    }
  }
  if (wv > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(wNor, 3));
    geo.setIndex(wIdx);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, railMat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
    // poteaux (un tous les 4 m)
    const pg = new THREE.BoxGeometry(0.12, 0.95, 0.12); pg.translate(0, 0.475, 0);
    const inst = new THREE.InstancedMesh(pg, postMat, postPos.length);
    const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
    postPos.forEach((p, k) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p[3]); mat4.compose(new THREE.Vector3(p[0], p[1], p[2]), q, s); inst.setMatrixAt(k, mat4); });
    inst.castShadow = true;
    if (sector > N) inst.frustumCulled = false; else inst.computeBoundingSphere();
    group.add(inst);
  }
  }
  return group;
}
