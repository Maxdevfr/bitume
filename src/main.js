// Point d'entrée : initialisation du rendu, chargement des ressources, construction du monde, boucle principale.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { QUALITY, loadSettings, saveSettings } from './config.js';
import { CARS } from './sim/cars.js';
import { World } from './sim/world.js';
import { racingLineGeometry } from './sim/ai.js';
import { trackDef } from './sim/tracks.js';
import { loadWorldTextures, makeTerrainMaterial, makeRoadMaterial } from './render/materials.js';
import { TerrainRenderer } from './render/terrainMesh.js';
import { buildRoad } from './render/roadMesh.js';
import { Atmosphere } from './render/sky.js';
import { Trees, makeWater } from './render/scenery.js';
import { buildProps } from './render/props.js';
import { buildTrackside } from './render/trackside.js';
import { CarAssets } from './render/carVisual.js';
import { Input } from './input.js';
import { Hud } from './ui/hud.js';
import { Game } from './game.js';
import { Menu } from './ui/menu.js';
import { Intro } from './ui/intro.js';
import { Mirrors } from './render/mirror.js';
import { NetSession, netInfo } from './net/session.js';
import { GroundShadows, shadowUniforms, receiveGroundShadows } from './render/groundShadows.js';
import { Effects } from './render/effects.js';
import { NightLights } from './render/lights.js';
import { AudioSystem } from './audio/audio.js';

const $ = (id) => document.getElementById(id);
const setProgress = (p, msg) => { $('bar').firstElementChild.style.width = Math.round(p * 100) + '%'; if (msg) $('loadmsg').textContent = msg; };
const tick = () => new Promise(r => setTimeout(r, 0));

const S = loadSettings();
if (!CARS[S.car]) S.car = 'f458';   // voiture retirée du jeu mais encore dans les réglages sauvegardés
const canvas = $('c');
const params = new URLSearchParams(location.search);
if (params.get('q')) S.quality = params.get('q');

// en automatique, on repart du préréglage où le jeu s'était stabilisé (oublié au bout de 3 jours : une passe sur batterie ne reste pas)
const kept = S.autoPreset && Date.now() - S.autoPreset.at < 3 * 86400e3 ? S.autoPreset.name : null;
let qualityName = S.quality === 'auto' ? (QUALITY[kept] ? kept : 'moyen') : S.quality;
let Q = QUALITY[qualityName];

// ---------------------------------------------------------------------------------------------------------------------------
async function boot() {
  setProgress(0.02, 'Initialisation du rendu…');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: params.get('aa') !== '0', powerPreference: 'high-performance', stencil: false, alpha: false });
  const gl = renderer.getContext();
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), Q.aniso);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = Q.shadow > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // r187 : PCFSoft a été retiré (PCF est filtré)
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.25, 14000);
  camera.position.set(0, 10, 0);

  // ---- ressources
  setProgress(0.06, 'Textures…');
  const tex = await loadWorldTextures(maxAniso, (p) => setProgress(0.06 + p * 0.14));
  setProgress(0.2, 'Modèles 3D…');
  const assets = new CarAssets();
  await assets.load((p) => setProgress(0.2 + p * 0.2));
  setProgress(0.4, 'Génération du relief et du circuit…');
  await tick();
  const world = await World.create((p) => { setProgress(0.4 + p * 0.25); }, trackDef(params.get('track') || S.track));
  setProgress(0.66, 'Calcul de la ligne de course…');
  await tick();
  const lineGeo = racingLineGeometry(world.track);

  // ---- scène
  setProgress(0.75, 'Construction du décor…');
  await tick();
  const uniforms = { uWet: { value: 0 }, uTime: { value: 0 } };
  const atmosphere = new Atmosphere(renderer, scene, { shadows: Q.shadow > 0, shadowSize: Q.shadow || 1024, time: S.time });
  const terrainMat = makeTerrainMaterial(tex, uniforms);
  const terrainR = new TerrainRenderer(world, terrainMat, scene, { ranges: Q.terrainRanges });
  const roadMat = makeRoadMaterial(tex, uniforms);
  const shadowU = shadowUniforms();   // ombres au sol du préréglage Bas
  receiveGroundShadows(terrainMat, shadowU); receiveGroundShadows(roadMat, shadowU);
  const road = buildRoad(world, roadMat, lineGeo);
  scene.add(road);
  const trees = new Trees(world, scene, { radius: Q.treeR, shadows: Q.shadow > 0, density: Q.trees });
  trees.near.setQuality(Q.tree3d, Q.shadow > 0);
  trees.near.camera = camera;
  await trees.near.load();
  const groundShadows = window.__shadows = new GroundShadows(world, trees, shadowU);
  groundShadows.enabled = !Q.shadow;
  const water = makeWater(scene);
  water.visible = !world.def.relief;   // pas de mer autour d'un circuit à l'intérieur des terres
  const props = buildProps(world, scene);
  if (world.def.trackside) {   // modèles 3D du bord de piste (affichage selon la distance à la caméra)
    const side = await buildTrackside(world, scene), base = props.update;
    props.update = (dt, night, t) => { base(dt, night, t); side.update(camera.position, night); };
  }
  terrainR.update(new THREE.Vector3(0, 0, 0), 99999);

  // ---- post-traitement
  const ctxPost = { renderer, scene, camera, composer: null, fxPass: null, bloom: null };
  const hud = new Hud(world);
  const input = new Input();
  const audio = new AudioSystem(S);
  const fx = new Effects(scene, world, Q);
  const mirrors = window.__mirrors = new Mirrors(renderer, scene, trees, fx);
  const nightLights = new NightLights(scene, world, atmosphere);
  const game = new Game({ renderer, scene, camera, world, assets, S, hud, input, atmosphere, terrainR, trees, water, uniforms, audio, fx, nightLights, props });
  const menu = new Menu(game, S, { QUALITY, applyQuality: (name) => applyQuality(name) });
  game.menu = menu;
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (session.active) audio.init(); }, true);
  const session = game.session = menu.session = new NetSession(game, menu, S);
  game.onPause = () => menu.pause();
  game.onFinish = () => menu.results();
  // en solo, passer à une autre fenêtre met en pause (en réseau rien ne se fige)
  addEventListener('blur', () => { if (!game.netRace && !game.photo && !game.autopilot && (game.state === 'racing' || game.state === 'countdown')) menu.pause(); });

  // ---- composer
  // Rapport de pixels cible : DPR × échelle du préréglage × résolution dynamique, plafonné de façon ABSOLUE par le préréglage
  // (Moyen = au plus 1 pixel par pixel CSS, même sur un écran HiDPI ; Haut 1,5 ; Ultra 2).
  function targetPixelRatio() { return Math.max(0.4, Math.min(devicePixelRatio * Q.scale, Q.maxScale) * dynScale); }
  /** Change seulement la taille des tampons (résolution dynamique, redimensionnement de la fenêtre) : pas de reconstruction. */
  function applyResolution() {
    const w = innerWidth, h = innerHeight;
    renderer.setPixelRatio(targetPixelRatio()); renderer.setSize(w, h, false);
    if (ctxPost.composer) ctxPost.composer.setSize(Math.floor(w * renderer.getPixelRatio()), Math.floor(h * renderer.getPixelRatio()));
  }
  function buildComposer() {
    const w = innerWidth, h = innerHeight;
    if (ctxPost.composer) { ctxPost.composer.dispose && ctxPost.composer.dispose(); ctxPost.composer = null; }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setPixelRatio(targetPixelRatio());
    renderer.setSize(w, h, false);
    const rtw = Math.floor(w * renderer.getPixelRatio()), rth = Math.floor(h * renderer.getPixelRatio());
    if (!Q.postFx) { ctxPost.composer = null; return; }
    const rt = new THREE.WebGLRenderTarget(rtw, rth, { type: THREE.HalfFloatType, samples: Q.msaa, colorSpace: THREE.LinearSRGBColorSpace });
    const comp = new EffectComposer(renderer, rt);
    comp.setPixelRatio(1); comp.setSize(rtw, rth);
    comp.addPass(new RenderPass(scene, camera));
    if (Q.bloom) { const b = new UnrealBloomPass(new THREE.Vector2(rtw / 2, rth / 2), 0.42, 0.55, 1.5); ctxPost.bloom = b; comp.addPass(b); }
    const fxPass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uSpeed: { value: 0 }, uTime: { value: 0 }, uVig: { value: 0.32 }, uRain: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uSpeed, uTime, uVig, uRain;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 c = vUv - 0.5; float r = length(c);
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  if (uSpeed > 0.03) {
    vec2 dir = c * (0.016 * uSpeed) * smoothstep(0.12, 0.7, r);
    col = vec3(0.0);
    for (int i = 0; i < 5; i++) { col += texture2D(tDiffuse, vUv - dir * float(i)).rgb; }
    col /= 5.0;
    float ca = 0.0016 * r * r * (1.0 + uSpeed * 2.0);
    col.r = mix(col.r, texture2D(tDiffuse, vUv - c * ca * 2.0).r, 0.7);
    col.b = mix(col.b, texture2D(tDiffuse, vUv + c * ca * 2.0).b, 0.7);
  }
  col *= 1.0 - uVig * smoothstep(0.25, 0.95, r * 1.25);
  col *= 1.0 + (h(floor(vUv * 900.0)) - 0.5) * 0.02;   // grain STATIQUE et multiplicatif : un bruit animé additif était amplifié par la courbe sRGB dans les zones sombres et scintillait à chaque image
  gl_FragColor = vec4(col, 1.0);
}`,
    });
    ctxPost.fxPass = fxPass; comp.addPass(fxPass);
    const outPass = new OutputPass();
    // étalonnage injecté dans la passe de sortie (pas de passe plein écran supplémentaire) : contraste, saturation,
    // teintes séparées (ombres froides / hautes lumières chaudes), appliqué en espace d'affichage après la tonalité
    outPass.material.uniforms.uSat = { value: 1.14 }; outPass.material.uniforms.uCon = { value: 1.1 }; outPass.material.uniforms.uNight = { value: 0 };
    outPass.material.fragmentShader = outPass.material.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse; uniform float uSat, uCon, uNight;')
      .replace(/(gl_FragColor = sRGBTransferOETF\( gl_FragColor \);\s*#endif)/, `$1
			{
				vec3 c = gl_FragColor.rgb;
				float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
				c = mix(vec3(l), c, uSat);
				c = (c - 0.5) * uCon + 0.5;
				vec3 shadowTint = mix(vec3(0.0, 0.012, 0.03), vec3(0.0, 0.02, 0.05), uNight);
				c += shadowTint * (1.0 - smoothstep(0.0, 0.45, l)) + vec3(0.028, 0.014, -0.004) * smoothstep(0.5, 1.0, l) * (1.0 - uNight);
				gl_FragColor.rgb = clamp(c, 0.0, 1.0);
			}`);
    outPass.material.needsUpdate = true;
    ctxPost.grade = { uniforms: outPass.material.uniforms };
    comp.addPass(outPass);
    ctxPost.composer = comp;
  }
  let dynScale = 1;
  let warmUntil = performance.now() + 6000, lastDyn = 0, slowRun = 0, fastRun = 0, dynCeil = 1, dynCeilUntil = 0, downgraded = false, lock30 = false;   // chauffe : compilation des shaders, chargement des blocs
  buildComposer();

  /** Précompile tous les shaders de la scène, y compris ceux des objets cachés (pluie, soleil/lune hors champ, voitures hors LOD…) :
   *  sinon chaque 1re apparition coûtait une image de ~45 ms (petit saut). Doit se faire dans l'état de rendu réel (cible linéaire du post-traitement ou écran). */
  function warmShaders() {
    const hidden = [], lamps = [];
    scene.traverse((o) => { if (o.visible || o === scene) return; (o.isLight ? lamps : hidden).push(o); });
    const prevTarget = renderer.getRenderTarget();
    try {
      for (const o of hidden) o.visible = true;
      if (ctxPost.composer) renderer.setRenderTarget(ctxPost.composer.renderTarget2);
      renderer.compile(scene, camera);                         // configuration de jour (phares éteints)
      if (lamps.length) { for (const o of lamps) o.visible = true; renderer.compile(scene, camera); const fc = []; scene.traverse((o) => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; fc.push(o); } }); renderer.render(scene, camera); for (const o of fc) o.frustumCulled = true; }   // + un vrai rendu : le 1er dessin avec projecteurs allumés (édition de liens, envoi des uniformes) coûtait ~80 ms à l'appui sur L   // configuration de nuit (le nombre de projecteurs fait partie de la clé de chaque shader éclairé)
    } catch (e) { console.warn('précompilation des shaders :', e); }
    if (!ctxPost.composer) {   // la vue des rétroviseurs rend dans une texture : variantes de shaders propres à compiler (jour et phares)
      try { for (const o of lamps) o.visible = false; mirrors.compile(); for (const o of lamps) o.visible = true; mirrors.compile(); } catch (e) { console.warn('précompilation rétroviseurs :', e); }
    }
    for (const o of hidden) o.visible = false;
    for (const o of lamps) o.visible = false;
    renderer.setRenderTarget(prevTarget);
  }
  window.__warmShaders = () => warmShaders();

  function applyQuality(name, silent) {
    qualityName = name; Q = QUALITY[name]; dynScale = 1;
    renderer.shadowMap.enabled = Q.shadow > 0;
    atmosphere.sun.castShadow = Q.shadow > 0;
    if (Q.shadow > 0 && atmosphere.sun.shadow.mapSize.x !== Q.shadow) { atmosphere.sun.shadow.mapSize.set(Q.shadow, Q.shadow); atmosphere.sun.shadow.map?.dispose(); atmosphere.sun.shadow.map = null; }
    terrainR.ranges = Q.terrainRanges;
    trees.radius = Q.treeR; trees.density = Q.trees; trees.castShadow = Q.shadow > 0;
    trees.near.setQuality(Q.tree3d, Q.shadow > 0);
    groundShadows.enabled = !Q.shadow;
    for (const [k, g] of trees.chunks) { trees.group.remove(g); g.traverse(o => o.isInstancedMesh && o.dispose()); } trees.chunks.clear();
    trees.clearGrass();
    fx.setQuality(Q);
    buildComposer();
    warmUntil = performance.now() + 3000;
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    warmShaders();
    if (!silent) { S.quality = name; saveSettings(S); }
  }
  game.applyQuality = (name, silent) => { pendingQ = null; lock30 = false; applyQuality(name, silent); };   // choix manuel dans le menu : immédiat

  // Changement AUTOMATIQUE de préréglage : il recompile tous les shaders (~1,8 s d'image figée). On ne le fait donc jamais en
  // conduisant : il attend la pause, l'arrivée ou le menu ; d'ici là, 30 images/s régulières couvrent le manque de puissance.
  let pendingQ = null;
  function requestQuality(name, cover) {
    if (pendingQ === name || qualityName === name) return;
    pendingQ = name;
    if (cover) { lock30 = true; dynScale = 1; applyResolution(); }
  }
  function applyPending() {
    if (!pendingQ || game.intro || !['paused', 'finished', 'menu'].includes(game.state)) return;
    const name = pendingQ; pendingQ = null;
    // après l'affichage de l'écran de pause, pour que le temps d'arrêt passe inaperçu
    requestAnimationFrame(() => setTimeout(() => { lock30 = false; slowRun = fastRun = probe = probeAvg = 0; applyQuality(name, true); S.autoPreset = { name, at: Date.now() }; saveSettings(S); }, 60));
  }

  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); applyResolution(); });

  // ---- prêt : menu principal
  setProgress(0.97, 'Dernières vérifications…');
  atmosphere.update(0.016, camera.position, camera.position);
  game.prepare('free');
  warmShaders();
  // intro : une fois par session (pas au rechargement quand on change de circuit) ; ?intro=0 la coupe, ?intro=1 la force
  let seen = false; try { seen = !!sessionStorage.getItem('bitume.intro'); } catch (e) { /* stockage indisponible */ }
  // invité (page ouverte depuis un autre ordinateur) ou retour après changement de circuit : droit au salon réseau
  const toLobby = params.get('net') === '1' || (await netInfo())?.role === 'guest';
  if (params.has('net')) { const u = new URL(location.href); u.searchParams.delete('net'); history.replaceState(null, '', u); }
  const wantIntro = !toLobby && params.get('intro') !== '0' && (params.get('intro') === '1' || !seen);
  setProgress(1, 'Prêt');
  await tick();
  if (wantIntro) { game.intro = new Intro(game, menu, audio); game.intro.gate(); }
  else { menu.main(); if (toLobby) session.enter(); $('loading').style.opacity = 0; setTimeout(() => $('loading').classList.add('hidden'), 650); }

  // ---- boucle
  const prof = { logic: 0, pre: 0, render: 0, n: 0 };
  let mirrorStrip = false;
  window.__prof = prof;
  let last = performance.now(), frames = 0, acc = 0, fpsAcc = 0, fpsN = 0, probe = 0, probeAvg = 0;
  const fpsEl = $('fps'); renderer.info.autoReset = false;
  if (params.get('fps')) fpsEl.classList.remove('hidden');
  window.__game = game; window.__ctx = { renderer, scene, camera, hud, input, atmosphere, S, ctxPost, get Q() { return Q; }, get dyn() { return dynScale; }, set dyn(v) { dynScale = v; applyResolution(); }, get lock30() { return lock30; }, set lock30(v) { lock30 = v; }, requestQuality, get qualityName() { return qualityName; } };
  function loop(now) {
    requestAnimationFrame(loop);
    if (lock30 && now - last < 29) return;   // présentation verrouillée à 30 images/s : une cadence régulière vaut mieux qu'un 60/30 irrégulier
    let dt = (now - last) / 1000; last = now;
    if (dt > 0.25) dt = 0.25;
    if (document.hidden) return;
    const tA = performance.now();
    game.frame(dt);
    const tB = performance.now();
    // post-fx
    if (ctxPost.fxPass) {
      const u = ctxPost.fxPass.uniforms;
      const sp = game.player ? game.player.veh.speed : 0;
      u.uSpeed.value += ((game.state === 'racing' ? clamp01((sp - 35) / 60) : 0) - u.uSpeed.value) * Math.min(1, dt * 3);
      u.uTime.value = (now / 1000) % 100; u.uVig.value = 0.3 + 0.12 * atmosphere.weather.rain;
      if (ctxPost.grade) ctxPost.grade.uniforms.uNight.value = atmosphere.night;
    }
    renderer.toneMappingExposure = atmosphere.exposure;
    groundShadows.update(renderer, camera, atmosphere);
    const strip = mirrors.update(game, S.mirror !== false);
    if (strip !== mirrorStrip) { mirrorStrip = strip; $('hud').classList.toggle('with-mirror', strip); }
    const tC = performance.now();
    if (ctxPost.composer) ctxPost.composer.render(dt); else renderer.render(scene, camera);
    if (strip) mirrors.drawStrip();
    const tD = performance.now();
    prof.logic += tB - tA; prof.pre += tC - tB; prof.render += tD - tC; prof.n++;
    // mesure des performances → résolution dynamique et qualité automatique
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.6) {
      const avg = fpsAcc / fpsN; fpsAcc = 0; fpsN = 0;
      if (fpsEl && !fpsEl.classList.contains('hidden')) fpsEl.textContent = `${(1 / avg).toFixed(0)} fps · logique ${(prof.logic / prof.n).toFixed(1)} ms · cpu-rendu ${(prof.render / prof.n).toFixed(1)} ms · ${renderer.info.render.calls} appels · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tri · ×${dynScale.toFixed(2)} · ${qualityName}`;
      prof.logic = prof.pre = prof.render = 0; prof.n = 0;
      const tNow = performance.now();
      if ((S.quality === 'auto' || params.get('dyn')) && tNow > warmUntil && game.state !== 'paused') {
        // Écran à 60 Hz : une image qui dépasse 16,7 ms attend le vsync suivant (33 ms) → à-coups visibles même à 45-55 fps de moyenne.
        // On vise donc des images < 17,5 ms : 2 fenêtres lentes consécutives → -8 % de résolution ; on ne remonte (+4 %) qu'après ~7 s tenues,
        // et jamais au-dessus de l'échelle qui venait d'échouer pendant 30 s (sinon oscillation permanente).
        if (tNow - lastDyn > 1200) {
          if (avg > (lock30 ? 1 / 28 : 1 / 57)) {
            fastRun = 0;
            if (dynScale <= 0.7 && !lock30 && ++slowRun >= 3) {
              slowRun = 0; lastDyn = tNow;
              // 60 i/s hors de portée même à 0,7× : d'abord le préréglage Bas (qui tient 60 i/s sur un GPU intégré) ; si ça ne suffit pas, 30 i/s verrouillés
              if (S.quality === 'auto' && qualityName !== 'bas') { requestQuality('bas', true); downgraded = true; }
              else { lock30 = true; dynScale = 1; applyResolution(); }
            }
            else if (lock30 && dynScale > 0.6 && ++slowRun >= 2) { dynCeil = dynScale; dynCeilUntil = tNow + 30000; dynScale = Math.max(0.6, dynScale * 0.92); slowRun = 0; applyResolution(); lastDyn = tNow; }
            else if (!lock30 && dynScale > 0.7 && ++slowRun >= 2) { dynCeil = dynScale; dynCeilUntil = tNow + 30000; dynScale = Math.max(0.7, dynScale * 0.9); applyResolution(); lastDyn = tNow; slowRun = 0; }
          } else {
            slowRun = 0;
            if (dynScale < 1 && ++fastRun >= 12) {
              fastRun = 0; const up = Math.min(1, dynScale * 1.04);
              if (tNow > dynCeilUntil || up < dynCeil) { dynScale = up; applyResolution(); lastDyn = tNow; }
            }
          }
        }
        // préréglage : on ne descend que si la machine est vraiment à la peine (moyenne < 28 fps sur ~5 s), on ne monte qu'une fois
        if (S.quality === 'auto') {
          probe++; probeAvg += avg;
          if (probe >= 8) {
            const m = probeAvg / probe; probe = 0; probeAvg = 0;
            // on ne change de préréglage que si la résolution dynamique est épuisée et que ça rame encore
            if (m > (lock30 ? 1 / 24 : 1 / 30) && dynScale <= 0.62 && qualityName !== 'bas') { requestQuality(qualityName === 'haut' || qualityName === 'ultra' ? 'moyen' : 'bas', true); downgraded = true; }
            else if (m < 1 / 100 && qualityName === 'moyen' && !downgraded) requestQuality('haut', false);
          }
        }
      }
    }
    applyPending();
    renderer.info.reset();
  }
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  requestAnimationFrame(loop);
  if (params.get('autostart')) { menu.startMode(params.get('autostart')); }
}

boot().catch((e) => { console.error(e); const m = $('loadmsg'); if (m) { m.style.color = '#ff6b5e'; m.textContent = 'Erreur : ' + (e && e.message || e); } });
