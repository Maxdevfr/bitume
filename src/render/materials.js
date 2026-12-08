// Matériaux du décor : terrain (mélange de 5 textures selon pente/altitude/surface) et route (asphalte + marquages + gomme).
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
export function loadTex(url, { srgb = true, repeat = true, aniso = 8 } = {}) {
  return new Promise((resolve, reject) => {
    loader.load(url, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
      t.anisotropy = aniso;
      t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      resolve(t);
    }, undefined, reject);
  });
}

export async function loadWorldTextures(aniso, onProgress) {
  const names = {
    grass: 'grass_diff', grass2: 'grass2_diff', dirt: 'dirt_diff', rock: 'rock_diff', gravel: 'gravel_diff',
    asphalt: 'asphalt_diff', asphaltN: 'asphalt_nor', asphaltR: 'asphalt_rough', grassN: 'grass_nor', rockN: 'rock_nor',
  };
  const out = {}; let done = 0;
  const keys = Object.keys(names);
  await Promise.all(keys.map(async (k) => {
    const srgb = !(k.endsWith('N') || k.endsWith('R'));
    out[k] = await loadTex(`assets/textures/${names[k]}.jpg`, { srgb, aniso });
    done++; if (onProgress) onProgress(done / keys.length);
  }));
  return out;
}

let _noiseTex = null;
/** Texture de bruit répétable (3 canaux indépendants) : remplace des dizaines d'instructions de bruit dans les shaders. */
export function noiseTexture() {
  if (_noiseTex) return _noiseTex;
  const N = 128, d = new Uint8Array(N * N * 4);
  // bruit de valeur lissé sur une grille 16×16 → pas de coupure visible au bouclage
  const rnd = (seed) => { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
  for (let c = 0; c < 4; c++) {
    const r = rnd(1234 + c * 77), G = 16, grid = new Float32Array(G * G); for (let i = 0; i < G * G; i++) grid[i] = r();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let v = 0, amp = 0.55, tot = 0;
      for (let o = 0; o < 3; o++) {
        const f = G / N * (1 << o), gx = x * f, gy = y * f, ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = grid[(iy % G) * G + (ix % G)], b = grid[(iy % G) * G + ((ix + 1) % G)], cc = grid[((iy + 1) % G) * G + (ix % G)], dd = grid[((iy + 1) % G) * G + ((ix + 1) % G)];
        v += amp * (a + (b - a) * sx + (cc - a) * sy + (a - b - cc + dd) * sx * sy); tot += amp; amp *= 0.5;
        if (o === 1 && G * 2 > N) break;
      }
      d[(y * N + x) * 4 + c] = Math.round(v / tot * 255);
    }
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return (_noiseTex = t);
}

/** Matériau du terrain : Lambert (pas de PBR spéculaire sur de l'herbe) + mélange de textures par sommet (aSplat), normal maps
 *  et détails seulement à courte distance, bruit lu dans une texture, neige / strates / occlusion par sommet. */
export function makeTerrainMaterial(tex, uniforms) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const noise = noiseTexture();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, {
      tGrass: { value: tex.grass }, tGrass2: { value: tex.grass2 }, tDirt: { value: tex.dirt }, tRock: { value: tex.rock }, tGravel: { value: tex.gravel },
      tGrassN: { value: tex.grassN }, tRockN: { value: tex.rockN }, tNoise: { value: noise },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aSplat;\nattribute float aAO;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWN;\nvarying float vAO;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSplat = aSplat; vWPos = position; vWN = normal; vAO = aAO;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tGrass, tGrass2, tDirt, tRock, tGravel, tGrassN, tRockN, tNoise;
uniform float uWet;
varying vec4 vSplat; varying vec3 vWPos; varying vec3 vWN; varying float vAO;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float dN = length(vViewPosition);
  if (dN < 140.0) {
    vec3 Nw = normalize(vWN);
    vec3 Tw = normalize(vec3(1.0, 0.0, 0.0) - Nw * Nw.x);
    vec3 Bw = cross(Nw, Tw);
    vec3 ng = texture2D(tGrassN, vWPos.xz * 0.22).xyz * 2.0 - 1.0;
    vec3 nm = ng;
    if (vSplat.b > 0.15) { vec3 nr = texture2D(tRockN, vWPos.xz * 0.12).xyz * 2.0 - 1.0; nm = mix(ng, nr, clamp(vSplat.b * 1.3, 0.0, 1.0)); }
    nm.xy *= 0.85 * (1.0 - smoothstep(60.0, 140.0, dN));
    vec3 nW = normalize(Tw * nm.x + Bw * nm.y + Nw * nm.z);
    normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
  }
}`)
      .replace('#include <map_fragment>', `
vec2 p = vWPos.xz;
float dist = length(vViewPosition);
vec3 nA = texture2D(tNoise, p * 0.0031).rgb;
vec3 nB = texture2D(tNoise, p * 0.021 + 0.37).rgb;
float n1 = nA.r, n2 = nB.g;
// herbe : détail fin (proche) + grande échelle (évite la répétition), teintes vertes / sèches par plaques
vec3 grass = texture2D(tGrass2, p * 0.075 + 0.5).rgb;
if (dist < 260.0) grass = mix(grass, texture2D(tGrass, p * 0.22).rgb, 0.55 * (1.0 - smoothstep(60.0, 260.0, dist)));
grass *= (0.62 + 0.44 * n2) * mix(vec3(0.86, 1.1, 0.7), vec3(1.05, 1.02, 0.66), smoothstep(0.35, 0.75, nA.g));
vec3 dirt = vec3(0.0), rockC = vec3(0.0), gravel = vec3(0.0);
if (vSplat.g > 0.02) dirt = texture2D(tDirt, p * 0.2).rgb;
if (vSplat.b > 0.02) {
  float steep = 1.0 - abs(normalize(vWN).y);
  rockC = mix(texture2D(tRock, p * 0.1).rgb, texture2D(tRock, vWPos.xy * 0.1).rgb, clamp(steep * 1.6, 0.0, 1.0));
  // roche chaude en bas, grise et froide en altitude (de loin, le brun uniforme faisait « carton »)
  rockC *= mix(vec3(1.08, 0.97, 0.85), vec3(0.86, 0.89, 0.93), smoothstep(40.0, 190.0, vWPos.y)) * (0.8 + 0.4 * nB.b) * (0.8 + 0.4 * texture2D(tNoise, vec2(vWPos.y * 0.01, 0.37 + vWPos.x * 0.0004)).r);
}
float wS = vSplat.r, wD = vSplat.g, wR = vSplat.b, wSand = vSplat.a;
float wG = clamp(1.0 - wS - wD - wR - wSand, 0.0, 1.0);
if (wG > 0.02) gravel = texture2D(tGravel, p * 0.3).rgb * 0.9;
vec3 sand = vec3(0.80, 0.72, 0.55) * (0.78 + 0.3 * nB.r);
vec3 col = grass * wS + dirt * wD + rockC * wR + sand * wSand + gravel * wG;
col /= max(wS + wD + wR + wSand + wG, 1e-3);
// talus raides : la projection en plan étire les textures (stries verticales) → terre rocheuse projetée sur l'axe horizontal dominant
{
  vec3 nn = normalize(cross(dFdx(vWPos), dFdy(vWPos)));   // normale géométrique (celle du maillage est lissée)
  // au loin on prend la normale lissée : la normale par triangle dessinait des facettes sur les montagnes
  float kSteep = smoothstep(0.16, 0.38, 1.0 - abs(mix(nn.y, normalize(vWN).y, smoothstep(160.0, 420.0, dist))));
  if (kSteep > 0.01) {
    float ax = abs(nn.x), az = abs(nn.z), inv = 1.0 / max(ax + az, 1e-3);
    vec3 sr = (texture2D(tRock, vWPos.zy * 0.1).rgb * ax + texture2D(tRock, vWPos.xy * 0.1).rgb * az) * inv;
    sr *= mix(vec3(1.06, 0.96, 0.84), vec3(0.85, 0.88, 0.93), smoothstep(40.0, 190.0, vWPos.y)) * (0.8 + 0.4 * nB.b);
    col = mix(col, sr, kSteep * 0.9);
  }
}
// montagnes au loin : ravines et strates à grande échelle, forêts sur les pentes douces, voile bleuté de l'atmosphère
float far = smoothstep(350.0, 900.0, dist);
if (far > 0.01) {
  float up = normalize(vWN).y;
  vec3 big = texture2D(tRock, vec2(vWPos.x + vWPos.z, vWPos.y * 2.2) * 0.0042).rgb;
  col *= mix(1.0, 0.55 + 1.25 * dot(big, vec3(0.333)), far * smoothstep(0.02, 0.2, 1.0 - up));
  float forest = smoothstep(0.42, 0.6, nA.b * 0.55 + nB.g * 0.45) * smoothstep(0.62, 0.84, up) * smoothstep(12.0, 40.0, vWPos.y) * (1.0 - smoothstep(130.0, 200.0, vWPos.y + 40.0 * (n1 - 0.5)));
  vec3 woods = vec3(0.035, 0.075, 0.035) * (0.55 + 0.9 * texture2D(tNoise, p * 0.06).r);
  col = mix(col, woods, forest * far * 0.92);
  col = mix(col, vec3(0.17, 0.26, 0.42), smoothstep(600.0, 3000.0, dist) * 0.42);
}
float snow = smoothstep(225.0, 290.0, vWPos.y + 38.0 * (n1 - 0.5)) * smoothstep(0.5, 0.85, normalize(vWN).y);
col = mix(col, vec3(0.9, 0.93, 0.97) * (0.9 + 0.1 * n2), snow);
col *= mix(1.0, 0.62, uWet) * vAO;
diffuseColor.rgb *= col;`);
  };
  return m;
}

/** Matériau de la route. Attributs : aRoad (latéral m, longitudinal m), aInfo (demi-largeur, gomme, bord, 0). */
export function makeRoadMaterial(tex, uniforms) {
  const nm = tex.asphaltN, rm = tex.asphaltR, dm = tex.asphalt;
  for (const t of [nm, rm, dm]) t.repeat.set(1 / 3.2, 1 / 3.2);
  const m = new THREE.MeshStandardMaterial({ color: 0xbfbfbf, map: dm, normalMap: nm, roughnessMap: rm, roughness: 1, metalness: 0 });
  m.normalScale.set(1.1, 1.1);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 aRoad;\nattribute vec4 aInfo;\nvarying vec2 vRoad;\nvarying vec4 vInfo;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRoad = aRoad; vInfo = aInfo;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uWet; uniform float uTime;
varying vec2 vRoad; varying vec4 vInfo;
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <map_fragment>', `
#include <map_fragment>
float lat = vRoad.x, along = vRoad.y, hw = vInfo.x;
float aboveEdge = abs(lat) - hw;
// variation de teinte à grande échelle (rapiéçage) + zones de gomme
float patchN = vnoise(vRoad * vec2(0.09, 0.05)) * 0.5 + vnoise(vRoad * vec2(0.4, 0.2)) * 0.3;
diffuseColor.rgb *= 0.88 + 0.28 * patchN;
// (la gomme de la ligne de course est un ruban séparé, voir roadMesh.js : le dessiner par pixel ici coûtait ~0,5 ms)
// lignes de rive blanches (le long du bord, sur la chaussée)
float edge = 1.0 - smoothstep(0.0, 0.07, abs(abs(lat) - (hw - 0.5)) - 0.1);
edge *= step(abs(lat), hw + 0.01);
float wear = 0.65 + 0.35 * vnoise(vRoad * vec2(2.0, 1.2));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.78, 0.74), edge * 0.92 * wear);
// accotement (hors chaussée) : plus clair, plus usé
float shoulder = smoothstep(0.0, 0.25, aboveEdge);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.14, 1.05) + 0.015, shoulder);
// ligne de départ / arrivée : damier
float startLine = vInfo.z;
if (startLine > 0.5) {
  vec2 cq = floor(vec2(lat / 0.9, along / 0.9));
  float chk = mod(cq.x + cq.y, 2.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(chk > 0.5 ? 0.95 : 0.04), 0.96 * step(abs(lat), hw));
}`)
      .replace('#include <roughnessmap_fragment>', `
#include <roughnessmap_fragment>
float puddle = smoothstep(0.52, 0.66, vnoise(vRoad * vec2(0.22, 0.10) + 3.0) + 0.25 * vnoise(vRoad*vec2(0.9,0.6)));
roughnessFactor = mix(roughnessFactor * 0.95, 0.10, uWet * (0.55 + 0.45 * puddle));
diffuseColor.rgb *= mix(1.0, 0.62, uWet);`);
  };
  return m;
}
