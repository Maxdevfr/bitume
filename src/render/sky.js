// Ciel, soleil, lune, étoiles, brouillard, ambiance et météo (clair / nuageux / pluie / brouillard), cycle jour-nuit.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, lerp, smoothstep, mulberry32 } from '../util.js';

const v3 = (r, g, b) => new THREE.Color(r, g, b);
/** Le ciel de three.js rayonne très fort près du soleil (diffusion de Mie) : on borne sa luminance (≈1,35) pour que le bloom
 *  ne noie pas l'écran ; le cœur du soleil est dessiné à part (sprite). */
function clampSky(sky) {
  // rayonnement du ciel borné (évite le blanc brûlé près du soleil) + désaturation par temps couvert (trous bleus criards sinon)
  sky.material.uniforms.uOver = { value: 0 };
  sky.material.fragmentShader = sky.material.fragmentShader
    .replace('void main()', 'uniform float uOver;\nvoid main()')
    .replace('gl_FragColor = vec4( texColor, 1.0 );', 'vec3 sc = texColor; sc = min(sc, vec3(1.0)) + (1.0 - exp(-max(sc - 1.0, 0.0))) * 0.35; float skyL = dot(sc, vec3(0.2126, 0.7152, 0.0722)); sc = mix(sc, vec3(skyL) * vec3(0.96, 0.985, 1.03), uOver); gl_FragColor = vec4( sc, 1.0 );');
}

export class Atmosphere {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene
   */
  constructor(renderer, scene, opts = {}) {
    this.renderer = renderer; this.scene = scene;
    this.sky = new Sky(); this.sky.scale.setScalar(9000);
    clampSky(this.sky);
    scene.add(this.sky);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82; u.showSunDisc.value = 0;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.sun = new THREE.DirectionalLight(0xfff1dd, 3.2);
    this.sun.castShadow = opts.shadows !== false;
    const sz = opts.shadowSize || 2048;
    this.sun.shadow.mapSize.set(sz, sz);
    const sc = this.sun.shadow.camera; sc.layers.enable(1);   // calque 1 : maillages d'ombre des voitures (invisibles à l'écran)
    sc.near = 10; sc.far = 700; sc.left = -92; sc.right = 92; sc.top = 92; sc.bottom = -92;
    this.sun.shadow.bias = -0.00035; this.sun.shadow.normalBias = 0.8;
    scene.add(this.sun); scene.add(this.sun.target);
    this.moon = new THREE.DirectionalLight(0x8fa8ff, 0);
    scene.add(this.moon);
    this.hemi = new THREE.HemisphereLight(0xbcd2ff, 0x4a4a3a, 0.35);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0xaec4dc, 0.00022);
    // étoiles
    const rnd = mulberry32(5), n = 1800, p = new Float32Array(n * 3), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = rnd() * Math.PI * 2, ph = Math.acos(rnd() * 0.96 + 0.04), r = 8000;
      p[i * 3] = r * Math.sin(ph) * Math.cos(th); p[i * 3 + 1] = r * Math.cos(ph); p[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const b = 0.5 + rnd() * 0.5; c[i * 3] = b; c[i * 3 + 1] = b * (0.85 + rnd() * 0.15); c[i * 3 + 2] = b;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(p, 3)); sg.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.stars.renderOrder = -10;
    scene.add(this.stars);
    // nuages (dôme 2D)
    this.clouds = this._makeClouds(); this.clouds.visible = false;   // nuages : ceux du shader de ciel (éclairés par le soleil)
    scene.add(this.clouds);
    this.photoSky = this._makePhotoSky(); scene.add(this.photoSky);
    // état
    this.time = opts.time ?? 15.5;   // heure (0-24)
    this.weather = { clouds: 0.25, rain: 0, fog: 0, wet: 0 };
    this.target = { clouds: 0.25, rain: 0, fog: 0 };
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envSky = new Sky(); this.envSky.scale.setScalar(450); this.envScene.add(this.envSky); clampSky(this.envSky);
    this.envSky.material.uniforms.showSunDisc.value = 0;   // le disque solaire (très lumineux) saturerait l'éclairage ambiant
    this.envTarget = null; this.envTimer = 99; this.envDirty = false;
    this.exposure = 1;
    // lumière ambiante nocturne, lune et halo solaire (sprites suivant la caméra)
    this.amb = new THREE.AmbientLight(0x2a3a70, 0); scene.add(this.amb);
    const glowTex = (inner, outer) => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, inner); gr.addColorStop(0.18, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx; };
    const moonTex = () => {   // disque lunaire net (mers sombres, bord légèrement adouci) dans un halo doux
      const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); gr.addColorStop(0, 'rgba(170,190,255,0.5)'); gr.addColorStop(0.1, 'rgba(150,170,255,0.32)'); gr.addColorStop(0.35, 'rgba(120,140,235,0.08)'); gr.addColorStop(1, 'rgba(100,120,220,0)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      const R = S * 0.085; g.save(); g.beginPath(); g.arc(S / 2, S / 2, R, 0, Math.PI * 2); g.clip();
      g.fillStyle = 'rgb(236,240,250)'; g.fillRect(0, 0, S, S);
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(120,132,160,${0.18 + rnd() * 0.18})`; g.beginPath(); g.ellipse(S / 2 + (rnd() - 0.5) * R * 1.2, S / 2 + (rnd() - 0.5) * R * 1.2, R * (0.12 + rnd() * 0.22), R * (0.1 + rnd() * 0.18), rnd() * 3, 0, Math.PI * 2); g.fill(); }
      g.restore();
      const edge = g.createRadialGradient(S / 2, S / 2, R * 0.85, S / 2, S / 2, R * 1.35); edge.addColorStop(0, 'rgba(235,240,255,0)'); edge.addColorStop(0.5, 'rgba(210,222,255,0.35)'); edge.addColorStop(1, 'rgba(200,215,255,0)'); g.fillStyle = edge; g.fillRect(0, 0, S, S);
      const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx;
    };
    this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex(), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    this.moonSprite.scale.setScalar(1500); this.moonSprite.renderOrder = -4; scene.add(this.moonSprite);
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex('rgba(255,240,210,0.9)', 'rgba(255,200,120,0)'), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    this.sunGlow.scale.setScalar(2300); this.sunGlow.renderOrder = -3; scene.add(this.sunGlow);
    this.sunCore = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex('rgba(255,252,240,1)', 'rgba(255,235,190,0)'), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, color: new THREE.Color(1.6, 1.45, 1.2) }));
    this.sunCore.scale.setScalar(380); this.sunCore.renderOrder = -2; scene.add(this.sunCore);
    this.setTime(this.time, true);
  }

  /** Ciel photographié (Poly Haven, CC0) : demi-sphère visible de jour par temps clair, fondue ensuite dans le ciel calculé. */
  _makePhotoSky() {
    const tex = new THREE.TextureLoader().load('assets/textures/sky.jpg');
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false, toneMapped: false });
    mat.onBeforeCompile = (sh) => {   // fondu vers la brume à l'horizon
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= smoothstep(0.004, 0.13, vMapUv.y);');
    };
    const m = new THREE.Mesh(new THREE.SphereGeometry(7200, 64, 20, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    m.renderOrder = -6; m.frustumCulled = false;
    return m;
  }

  _makeClouds() {
    const geo = new THREE.SphereGeometry(7000, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
      uniforms: { uTime: { value: 0 }, uCover: { value: 0.3 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uDay: { value: 1 }, uGray: { value: 0 } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
varying vec3 vDir; uniform float uTime, uCover, uDay, uGray; uniform vec3 uSun;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*n(p); p=p*2.03+vec2(1.7,9.2); a*=0.5; } return s; }
void main(){
  vec3 d = normalize(vDir); if (d.y < 0.02) discard;
  vec2 uv = d.xz / (d.y + 0.18) * 0.9 + vec2(uTime*0.004, uTime*0.0016);
  float c = fbm(uv) ; float dens = smoothstep(1.0 - uCover*0.95, 1.0 - uCover*0.95 + 0.28, c + 0.18*fbm(uv*3.1));
  float fade = smoothstep(0.02, 0.22, d.y);
  float lit = clamp(dot(vec3(0.0,1.0,0.0), uSun)*0.5+0.5, 0.0, 1.0);
  float sunDot = max(dot(d, normalize(uSun)), 0.0);
  float edge = fbm(uv*1.15 + 3.0);
  vec3 base = mix(vec3(1.0,0.98,0.95), vec3(0.55,0.58,0.64), clamp(uGray + (1.0-edge)*0.35, 0.0, 1.0));
  vec3 col = base * (0.35 + 0.75*uDay) * (0.7 + 0.5*pow(sunDot, 3.0));
  col = mix(col, vec3(0.9,0.55,0.3), (1.0-uDay)*0.0);
  gl_FragColor = vec4(col, dens * fade * (0.25 + 0.7*uDay) * (0.85 + 0.15*uGray));
}`,
    });
    const m = new THREE.Mesh(geo, mat); m.renderOrder = -5; m.frustumCulled = false;
    return m;
  }

  setTime(h, force = false) {
    this.time = ((h % 24) + 24) % 24;
    // trajectoire solaire d'été : lever 6 h, midi 13 h (hauteur ~57°), coucher 20 h ; nuit symétrique sous l'horizon
    const t = this.time;
    let sinEl, az;
    if (t >= 6 && t <= 20) { const d = (t - 6) / 14; sinEl = 0.84 * Math.sin(d * Math.PI); az = lerp(-1.35, 1.35, d); }
    else { const nt = (((t - 20) % 24 + 24) % 24) / 10; sinEl = -0.62 * Math.sin(nt * Math.PI); az = lerp(1.35, 3.3, nt); }
    const elev = Math.asin(clamp(sinEl, -1, 1));
    this.elev = elev;
    this.sunDir.set(Math.cos(elev) * Math.sin(az + 0.6), Math.sin(elev), Math.cos(elev) * Math.cos(az + 0.6)).normalize();
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
    this._applyWeather(true);   // changement d'heure = saut discret → environnement recalculé tout de suite
  }

  _applyWeather(force) {
    const el = this.elev, w = this.weather;
    const sunUp = Math.sin(el);
    const day = smoothstep(-0.14, 0.22, sunUp);                   // 0 nuit → 1 jour
    const twil = Math.exp(-Math.pow(sunUp / 0.2, 2));              // 1 à l'horizon (crépuscule / aube)
    const gray = clamp(Math.max(w.rain * 0.9, w.clouds * 0.55, w.fog * 0.5), 0, 1);
    this.twil = twil;
    // ciel
    const u = this.sky.material.uniforms;
    const over = clamp(Math.max(w.rain * 0.95, w.clouds * 0.7, w.fog * 1.05) - 0.08, 0, 0.9);
    u.uOver.value = over; this.envSky.material.uniforms.uOver.value = over;
    u.turbidity.value = lerp(3.2, 16, gray) + twil * 2.5;
    u.rayleigh.value = lerp(1.5, 0.4, gray) + twil * 0.9;
    u.mieCoefficient.value = lerp(0.004, 0.02, gray) + twil * 0.005;
    u.cloudCoverage.value = clamp(w.clouds * 0.85 + w.rain * 0.25, 0, 1); u.cloudDensity.value = lerp(0.32, 0.8, gray); u.cloudElevation.value = lerp(0.55, 0.3, gray);
    const e = this.envSky.material.uniforms;
    e.cloudCoverage.value = u.cloudCoverage.value; e.cloudDensity.value = u.cloudDensity.value; e.cloudElevation.value = u.cloudElevation.value;
    e.turbidity.value = u.turbidity.value; e.rayleigh.value = u.rayleigh.value; e.mieCoefficient.value = u.mieCoefficient.value; e.mieDirectionalG.value = u.mieDirectionalG.value;
    // soleil : chaud près de l'horizon
    this.sun.intensity = 2.35 * Math.pow(smoothstep(-0.02, 0.36, sunUp), 0.8) * lerp(1, 0.22, gray);
    const warm = clamp(twil * 1.15, 0, 1);
    this.sun.color.setRGB(1.0, lerp(0.96, 0.62, warm), lerp(0.9, 0.36, warm));
    this.sun.position.copy(this.sunDir).multiplyScalar(500);
    // lune, lumière ambiante nocturne (froide, bleutée) : la nuit reste jouable
    const night = 1 - day;
    this.moon.intensity = 0.8 * Math.pow(night, 1.4) * lerp(1, 0.5, gray);
    this.moon.position.set(-this.sunDir.x, Math.max(0.42, -this.sunDir.y), -this.sunDir.z).multiplyScalar(300);
    this.hemi.intensity = lerp(0.42, 0.3, day) * lerp(1, 1.25, gray);
    this.hemi.color.setRGB(lerp(0.2, 0.72, day), lerp(0.28, 0.82, day), lerp(0.5, 1.0, day));
    this.hemi.groundColor.setRGB(lerp(0.05, 0.3, day), lerp(0.06, 0.28, day), lerp(0.1, 0.22, day));
    this.amb.intensity = 0.5 * Math.pow(night, 1.2);
    this.exposure = lerp(1.6, 0.86, day) * lerp(1, 1.15, gray);
    // brouillard / horizon
    const fogCol = new THREE.Color().setRGB(lerp(0.035, 0.52, day), lerp(0.05, 0.68, day), lerp(0.1, 0.9, day));
    fogCol.lerp(new THREE.Color(0.98, 0.58, 0.34), twil * 0.6 * (1 - gray));
    fogCol.lerp(new THREE.Color(0.55 * day + 0.05, 0.58 * day + 0.06, 0.62 * day + 0.08), gray * 0.8);
    this.scene.fog.color.copy(fogCol);
    this.scene.fog.density = lerp(0.00042, 0.0009, w.rain) + w.fog * 0.0055;   // perspective atmosphérique : les montagnes lointaines s'éclaircissent et se bleutent
    if (this.scene.background !== null) this.scene.background = null;
    this.stars.material.opacity = clamp(1 - day * 1.5, 0, 1) * (1 - gray);
    this.moonSprite.material.opacity = clamp(1 - day * 1.6, 0, 1) * (1 - gray * 0.8);
    this.sunGlow.material.opacity = 0.22 * smoothstep(-0.05, 0.25, sunUp) * (1 - sunUp * 0.6) * (1 - gray * 0.85);
    this.sunGlow.material.color.setRGB(1.0, lerp(0.92, 0.55, warm), lerp(0.75, 0.25, warm));
    this.sunCore.material.opacity = smoothstep(-0.06, 0.1, sunUp) * (1 - gray * 0.92);
    this.sunCore.material.color.setRGB(1.7, lerp(1.5, 0.9, warm), lerp(1.25, 0.5, warm));
    // ciel photo : plein jour et dégagé ; absent matin/soir, la nuit, sous la pluie ou dans le brouillard
    const photo = day * (1 - clamp(gray * 3 - 0.2, 0, 1)) * smoothstep(0.45, 0.65, sunUp);   // soleil de la photo à 53° : seulement quand celui du jeu est haut
    this.photoSky.material.opacity = photo; this.photoSky.visible = photo > 0.01;
    this.photoSky.rotation.y = Math.atan2(this.sunDir.x, this.sunDir.z) - (0.607 * Math.PI * 2 - Math.PI / 2);   // soleil de la photo (u = 0,607) face au soleil du jeu
    this.sunGlow.material.opacity *= 1 - 0.7 * photo; this.sunCore.material.opacity *= 1 - photo;
    const cm = this.clouds.material.uniforms; cm.uCover.value = clamp(w.clouds + w.rain * 0.6, 0, 1); cm.uSun.value.copy(this.sunDir); cm.uDay.value = day; cm.uGray.value = gray;
    this.day = day; this.gray = gray; this.night = night;
    this.scene.environmentIntensity = lerp(0.08, 0.5, day) * lerp(1, 0.8, gray);
    // environnement IBL : recalcul immédiat sur un changement brusque (heure, météo du menu),
    // espacé pendant une transition progressive (sinon un rendu cube + flous à chaque image)
    if (force) this.envTimer = 99; else this.envDirty = true;
  }

  /** Mise à jour par image : météo progressive, environnement IBL, position des ombres autour de la caméra. */
  update(dt, camPos, followPos) {
    const w = this.weather, t = this.target;
    let changed = false;
    for (const k of ['clouds', 'rain', 'fog']) {
      const d = t[k] - w[k];
      if (Math.abs(d) > 0.001) { w[k] += clamp(d, -dt * 0.08, dt * 0.08); changed = true; }
    }
    const wetT = clamp(w.rain * 1.2, 0, 1);
    if (Math.abs(wetT - w.wet) > 0.002) { w.wet += clamp(wetT - w.wet, -dt * (wetT > w.wet ? 0.05 : 0.01), dt * (wetT > w.wet ? 0.05 : 0.01)); }
    if (changed) this._applyWeather();
    this.sky.material.uniforms.time.value += dt; this.envSky.material.uniforms.time.value = this.sky.material.uniforms.time.value;
    this.photoSky.position.copy(camPos); this.clouds.position.copy(camPos); this.stars.position.copy(camPos); this.sky.position.copy(camPos);
    this.sunGlow.position.copy(camPos).addScaledVector(this.sunDir, 6500);
    this.sunCore.position.copy(camPos).addScaledVector(this.sunDir, 6400);
    this.moonSprite.position.set(camPos.x - this.sunDir.x * 6500, camPos.y + Math.max(0.42, -this.sunDir.y) * 6500, camPos.z - this.sunDir.z * 6500);
    // IBL : régénéré quand le ciel change (≤ 1 fois / 2,5 s en transition), sinon toutes les 90 s (dérive des nuages) ; chaque régénération
    // provoquait une image de 40-70 ms (petit saut périodique toutes les 12 s) → cubemap 128 et espacement
    this.envTimer += dt;
    if (this.envTimer > 90 || (this.envDirty && this.envTimer > 2.5)) {
      this.envTimer = 0; this.envDirty = false;
      const rt = this.pmrem.fromScene(this.envScene, 0, 1, 2000, { size: 128 });
      if (this.envTarget) this.envTarget.dispose();
      this.envTarget = rt; this.scene.environment = rt.texture;
      this._syncEnv = true;
    }
    // intensité d'environnement PAR MATÉRIAU : three.js ignore material.envMapIntensity quand l'environnement vient de scene.environment ;
    // les matériaux marqués userData.envK reçoivent donc l'environnement explicitement (envMap) avec leur propre facteur
    this._envT = (this._envT || 0) + dt;
    if (this._syncEnv || this._envT > 2) {
      this._syncEnv = false; this._envT = 0;
      const env = this.scene.environment, k0 = this.scene.environmentIntensity;
      this.scene.traverse((o) => { const m = o.material; if (m && !Array.isArray(m) && m.userData && m.userData.envK !== undefined) { if (m.envMap !== env) { if (!m.envMap) m.needsUpdate = true; m.envMap = env; } m.envMapIntensity = m.userData.envK * k0; } });
    }
    // soleil et ombres suivent la voiture (pas de défilement des texels)
    const fp = followPos || camPos;
    const size = this.sun.shadow.camera.right * 2, texel = size / this.sun.shadow.mapSize.x;
    // base orthonormée de la lumière
    const L = this.sunDir;
    const tx = Math.round(fp.x / texel) * texel, ty = Math.round(fp.y / texel) * texel, tz = Math.round(fp.z / texel) * texel;
    this.sun.target.position.set(tx, ty, tz);
    this.sun.position.set(tx + L.x * 400, ty + L.y * 400, tz + L.z * 400);
    this.sun.target.updateMatrixWorld();
  }

  /** Surcharge directe (menu) */
  setWeather(name, instant = false) {
    const presets = { clair: { clouds: 0.12, rain: 0, fog: 0 }, nuageux: { clouds: 0.75, rain: 0, fog: 0 }, pluie: { clouds: 1, rain: 0.9, fog: 0.12 }, brouillard: { clouds: 0.6, rain: 0, fog: 0.8 } };
    Object.assign(this.target, presets[name] || presets.clair);
    if (instant) { Object.assign(this.weather, this.target); this.weather.wet = clamp(this.weather.rain * 1.2, 0, 1); this._applyWeather(true); }
  }
}
