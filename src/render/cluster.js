// Combinés d'instruments intégrés à l'habitacle : un canevas 2D appliqué sur un plan, posé sur le compteur d'origine du modèle 3D.
//  - « dial »  : cadran rond de compte-tours (Ferrari) avec vitesse numérique, rapport, LED de changement de rapport, témoins
//  - « strip » : bandeau numérique (Concept électrique) : vitesse, mode, puissance / récupération, régime moteur
//  - « classic » : sept cadrans ronds à aiguilles (Skyline 1970), un seul canevas et un seul appel de dessin
// Le matériau est auto-éclairé (non éclairé par la scène) : lisible de jour comme de nuit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const DEG = Math.PI / 180;
const FONT = (w, px) => `${w} ${px}px Orbitron, "DejaVu Sans", sans-serif`;

export class Cluster {
  /** @param {object} cfg { kind, p:[x,y,z], n:[x,y,z], size:[w,h] } (repère voiture)  @param {THREE.Vector3} eye position de l'œil (repère voiture) */
  constructor(cfg, eye) {
    this.kind = cfg.kind; this.t = 0; this.last = '';
    if (cfg.kind === 'classic') { this._initClassic(cfg); return; }
    this.dark = cfg.face === 'dark';   // cadran à fond sombre (au lieu du jaune d'origine)
    const dial = cfg.kind === 'dial';
    const gt = cfg.kind === 'gt';
    const cw = dial ? 512 : 768, ch = dial ? 512 : gt ? 256 : 176;
    // canvas à demi-résolution (dessin en unités « logiques » via setTransform) : affiché sur ~100-300 px, une texture 512 px sans mipmaps crénelait les chiffres
    const kr = dial ? 0.5 : gt ? 0.75 : 0.5; this.kr = kr;
    this.cv = document.createElement('canvas'); this.cv.width = Math.round(cw * kr); this.cv.height = Math.round(ch * kr);
    this.g = this.cv.getContext('2d', { willReadFrequently: true });   // rendu logiciel : évite la synchronisation avec le GPU à chaque mise à jour
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4; this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter; this.tex.flipY = false;   // mise à jour 20 Hz : pas de mipmaps ni de retournement CPU
    this.tex.repeat.y = -1; this.tex.offset.y = 1;
    const mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    mat.color.setScalar(dial ? 1.05 : 1.25);   // léger sur-éclairage (la sortie est tonemappée)
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(cfg.size[0], cfg.size[1]), mat);
    this.mesh.renderOrder = 5; this.mesh.castShadow = false; this.mesh.receiveShadow = false; this.mesh.visible = false; this.mesh.frustumCulled = false;
    const n = new THREE.Vector3(...cfg.n).normalize();
    this.mesh.position.set(...cfg.p).addScaledVector(n, 0.004);
    // le plan fait face à la normale de la surface d'origine (légèrement tournée vers l'œil pour rester lisible)
    const toEye = eye ? new THREE.Vector3().copy(eye).sub(this.mesh.position).normalize() : n;
    const dir = n.clone().lerp(toEye, 0.35).normalize();
    this.mesh.lookAt(this.mesh.position.clone().add(dir));
    this.base = null;   // couche statique (cadran), construite à la première utilisation (la police est alors chargée)
  }

  /** v : Vehicle ; o : { units:'kmh'|'mph' } ; spec : fiche voiture */
  update(v, o, spec, now) {
    if (now - this.t < 50) return;   // 20 Hz
    this.t = now; this.g.setTransform(this.kr, 0, 0, this.kr, 0, 0);
    const mph = o && o.units === 'mph', spd = Math.abs(v.vFwd) * (mph ? 2.23694 : 3.6);
    if (this.kind === 'classic') { this._drawClassic(v, spec, spd, mph, o || {}); this.tex.needsUpdate = true; return; }
    if (this.kind === 'dial') this._drawDial(v, spec, spd, mph); else if (this.kind === 'gt') this._drawGT(v, spec, spd, mph); else this._drawStrip(v, spec, spd, mph);
    this.tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // « classic » : cfg.dials = [{ type, p, r, n }] (repère voiture). Atlas 640×384 : deux grands cadrans, cinq petits.
  _initClassic(cfg) {
    const W = 640, H = 384, kr = 0.8; this.kr = kr;
    this.cv = document.createElement('canvas'); this.cv.width = W * kr; this.cv.height = Math.round(H * kr);
    this.g = this.cv.getContext('2d', { willReadFrequently: true });
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4; this.tex.minFilter = THREE.LinearMipmapLinearFilter; this.tex.flipY = false;
    this.tex.repeat.y = -1; this.tex.offset.y = 1;
    let big = 0, small = 0; const geos = [];
    this.dials = cfg.dials.map((d) => {
      const cell = d.type === 'speed' || d.type === 'rpm' ? [256 * big++, 0, 256] : [128 * small++, 256, 128];
      const geo = new THREE.CircleGeometry(d.r, 40), uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (cell[0] + uv.getX(i) * cell[2]) / W, 1 - (cell[1] + (1 - uv.getY(i)) * cell[2]) / H);
      const z = new THREE.Vector3(...d.n).normalize(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
      geo.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(new THREE.Vector3(...d.p).addScaledVector(z, 0.004)));
      geos.push(geo);
      return { ...d, cell };
    });
    const mat = new THREE.MeshBasicMaterial({ map: this.tex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    geos.forEach((g) => g.dispose());
    this.mesh.visible = false; this.mesh.castShadow = false; this.mesh.receiveShadow = false; this.mesh.frustumCulled = false;
    this.base = null; this.baseNight = null; this.temp = 62;
  }

  _scales(spec, mph) {
    const red = spec.engine.redline;
    return {
      speed: { min: 0, max: mph ? 160 : 240, step: mph ? 20 : 40, sub: 4, label: mph ? 'MPH' : 'km/h' },
      rpm: { min: 0, max: Math.ceil(red / 1000 + 0.5), step: 1, sub: 2, label: '×1000 tr/min', red: red / 1000 },
      water: { min: 40, max: 120, step: 40, sub: 4, label: 'EAU °C', red: 108 },
      oil: { min: 0, max: 8, step: 4, sub: 4, label: 'HUILE bar' },
      fuel: { min: 0, max: 1, step: 0.5, sub: 4, label: 'ESSENCE', names: ['E', '½', 'F'] },
      volts: { min: 8, max: 16, step: 4, sub: 4, label: 'VOLTS' },
      clock: { min: 0, max: 12, step: 3, sub: 3, label: '', full: true },
    };
  }

  /** Couche fixe : cerclage chromé, fond noir, graduations ; blanc de jour, ambre rétro-éclairé la nuit. */
  _baseClassic(spec, mph, night) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 384; const g = c.getContext('2d', { willReadFrequently: true });
    const ink = night ? '#ffb257' : '#eceae2', S = this._scales(spec, mph);
    for (const d of this.dials) {
      const [x, y, s] = d.cell, sc = S[d.type], R = s / 2;
      g.save(); g.translate(x + R, y + R);
      const rim = g.createLinearGradient(-R, -R, R, R); rim.addColorStop(0, night ? '#4a443c' : '#e9eaec'); rim.addColorStop(0.5, '#4b4e54'); rim.addColorStop(1, night ? '#2a2622' : '#b9bcc2');
      g.fillStyle = rim; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
      const face = g.createRadialGradient(0, -R * 0.3, R * 0.1, 0, 0, R); face.addColorStop(0, night ? '#2b1a0a' : '#23252a'); face.addColorStop(1, '#08090b');
      g.fillStyle = face; g.beginPath(); g.arc(0, 0, R * 0.9, 0, 7); g.fill();
      const ang = (v) => this._dialAngle(sc, v);
      if (sc.red) { g.strokeStyle = '#d8261c'; g.lineWidth = R * 0.09; g.beginPath(); g.arc(0, 0, R * 0.79, ang(sc.red), ang(sc.max)); g.stroke(); }
      g.strokeStyle = ink; g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
      const n = Math.round((sc.max - sc.min) / sc.step) * sc.sub;
      for (let i = 0; i <= n; i++) {
        const a = ang(sc.min + (sc.max - sc.min) * i / n), major = i % sc.sub === 0;
        g.lineWidth = major ? R * 0.04 : R * 0.018;
        g.beginPath(); g.moveTo(Math.cos(a) * R * (major ? 0.68 : 0.74), Math.sin(a) * R * (major ? 0.68 : 0.74)); g.lineTo(Math.cos(a) * R * 0.84, Math.sin(a) * R * 0.84); g.stroke();
      }
      g.font = FONT(800, Math.round(R * (s > 200 ? 0.165 : 0.21)));
      for (let k = 0, v = sc.full ? sc.step : sc.min; v <= sc.max + 1e-6; v += sc.step, k++) {
        const a = ang(v); g.fillText(sc.names ? sc.names[k] : String(v), Math.cos(a) * R * 0.52, Math.sin(a) * R * 0.52);
      }
      g.font = FONT(600, Math.round(R * (s > 200 ? 0.095 : 0.14))); g.fillText(sc.label, 0, R * (sc.full ? 0 : s > 200 ? -0.26 : 0.5));
      g.restore();
    }
    return c;
  }
  _dialAngle(sc, v) {
    const f = clamp((v - sc.min) / (sc.max - sc.min), 0, 1);
    return sc.full ? (-90 + f * 360) * DEG : (135 + f * 270) * DEG;
  }

  _drawClassic(v, spec, spd, mph, o) {
    const g = this.g, night = (o.night || 0) > 0.35;
    if (!this.base || this.baseNight !== night || this.baseMph !== mph) { this.base = this._baseClassic(spec, mph, night); this.baseNight = night; this.baseMph = mph; }
    g.drawImage(this.base, 0, 0);
    const S = this._scales(spec, mph), rpm = v.rpm, t = o.time ?? 12;
    // l'eau chauffe quand on tire dessus, la pression d'huile suit le régime, la tension baisse un peu au ralenti
    this.temp += ((74 + 30 * clamp(rpm / spec.engine.redline, 0, 1)) - this.temp) * 0.004;
    const val = { speed: spd, rpm: rpm / 1000, water: this.temp, oil: 1.2 + 5.6 * clamp(rpm / 6000, 0, 1), fuel: 0.72, volts: rpm < 1400 ? 12.6 : 14.1 };
    const needle = (R, a, len, w, col) => { g.save(); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(-R * 0.16, -w); g.lineTo(R * len, -w * 0.35); g.lineTo(R * len, w * 0.35); g.lineTo(-R * 0.16, w); g.closePath(); g.fill(); g.restore(); };
    for (const d of this.dials) {
      const [x, y, s] = d.cell, R = s / 2, sc = S[d.type];
      g.save(); g.translate(x + R, y + R);
      if (d.type === 'clock') {
        needle(R, this._dialAngle(sc, t % 12), 0.5, R * 0.06, '#eceae2');
        needle(R, this._dialAngle(sc, (t % 1) * 12), 0.76, R * 0.04, '#eceae2');
      } else needle(R, this._dialAngle(sc, val[d.type]), 0.78, R * 0.04, night ? '#ff4a1a' : '#e8341c');
      g.fillStyle = '#17181c'; g.beginPath(); g.arc(0, 0, R * 0.11, 0, 7); g.fill();
      g.fillStyle = '#8d9096'; g.beginPath(); g.arc(0, 0, R * 0.035, 0, 7); g.fill();
      // fenêtre en bas des grands cadrans : rapport engagé (compte-tours), vitesse en chiffres (compteur), lisible d'un coup d'œil
      if (d.type === 'rpm' || d.type === 'speed') {
        const w = d.type === 'rpm' ? R * 0.34 : R * 0.7, txt = d.type === 'rpm' ? (v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear)) : String(Math.round(spd));
        g.fillStyle = '#050608'; g.fillRect(-w / 2, R * 0.55, w, R * 0.33);
        g.fillStyle = night ? '#ffb257' : '#ffd21a'; g.font = FONT(900, Math.round(R * 0.28)); g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(txt, 0, R * 0.725);
      }
      g.restore();
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  _drawDial(v, spec, spd, mph) {
    const g = this.g, W = 512, C = 256, red = spec.engine.redline, maxK = Math.ceil(red / 1000 + 0.5);
    if (!this.base) this.base = this._baseDial(red, maxK);
    g.clearRect(0, 0, W, W);
    g.drawImage(this.base, 0, 0);
    const ang = (k) => (135 + clamp(k / maxK, 0, 1) * 270) * DEG;
    // LED de changement de rapport (haut du cadran)
    const f = clamp((v.rpm / red - 0.78) / 0.2, 0, 1), nLed = 9;
    for (let i = 0; i < nLed; i++) {
      const on = f > (i + 0.5) / nLed, a = (-90 + (i - (nLed - 1) / 2) * 11) * DEG, x = C + Math.cos(a) * 205, y = C + Math.sin(a) * 205;
      g.beginPath(); g.arc(x, y, 9, 0, 7); g.fillStyle = on ? (i < 3 ? '#27e06a' : i < 6 ? '#ffd21a' : '#ff2a1a') : '#3a3200'; g.fill();
      if (on) { g.beginPath(); g.arc(x, y, 14, 0, 7); g.globalAlpha = 0.28; g.fill(); g.globalAlpha = 1; }
    }
    // vitesse numérique + rapport
    g.textAlign = 'center'; g.fillStyle = this.dark ? '#f2f2f2' : '#101010';
    g.font = FONT(800, 112); g.fillText(String(Math.round(spd)), C, C + 36);
    g.font = FONT(600, 26); g.fillText(mph ? 'MPH' : 'KM/H', C, C + 74);
    const gl = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear);
    g.fillStyle = this.dark ? '#0b0d11' : '#101010'; g.fillRect(C - 34, C + 100, 68, 66); g.fillStyle = v.gear < 0 ? '#ff5547' : '#ffd21a'; g.font = FONT(900, 58); g.fillText(gl, C, C + 153);
    // témoins : ABS / TCS (ambre quand ils interviennent), frein à main, feux
    const lamp = (x, label, on, col) => { g.font = FONT(800, 22); g.fillStyle = on ? col : (this.dark ? 'rgba(255,255,255,.2)' : 'rgba(0,0,0,.28)'); g.fillText(label, x, C + 214); };
    lamp(C - 86, 'ABS', v.assist.abs && v.absActive, '#d4540a'); lamp(C - 28, 'TC', v.assist.tcs && v.tcsActive, '#d4540a');
    lamp(C + 30, 'P', v.input.handbrake > 0.5, '#d41212'); lamp(C + 86, v.fuelCut ? 'LIM' : '', v.fuelCut, '#d41212');
    // aiguille
    const a = ang(v.rpm / 1000);
    g.save(); g.translate(C, C); g.rotate(a);
    g.translate(0, 3); g.beginPath(); g.moveTo(-24, -5); g.lineTo(188, -2.5); g.lineTo(188, 2.5); g.lineTo(-24, 5); g.closePath(); g.fillStyle = 'rgba(0,0,0,.3)'; g.fill(); g.translate(0, -3);
    g.beginPath(); g.moveTo(-24, -5); g.lineTo(188, -2.5); g.lineTo(188, 2.5); g.lineTo(-24, 5); g.closePath(); g.fillStyle = '#c4161c'; g.fill();
    g.restore();
    g.beginPath(); g.arc(C, C, 17, 0, 7); g.fillStyle = '#16161a'; g.fill(); g.beginPath(); g.arc(C, C, 6, 0, 7); g.fillStyle = '#888'; g.fill();
  }

  _baseDial(red, maxK) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 512; const g = cv.getContext('2d', { willReadFrequently: true }), C = 256;
    // bague noire, face jaune
    g.beginPath(); g.arc(C, C, 252, 0, 7); g.fillStyle = '#0b0b0d'; g.fill();
    const gr = g.createRadialGradient(C - 40, C - 60, 20, C, C, 236); gr.addColorStop(0, this.dark ? '#2b313b' : '#ffe34a'); gr.addColorStop(1, this.dark ? '#10131a' : '#e8b800');
    g.beginPath(); g.arc(C, C, 238, 0, 7); g.fillStyle = gr; g.fill();
    const ang = (k) => (135 + clamp(k / maxK, 0, 1) * 270) * DEG;
    // zone rouge
    g.beginPath(); g.arc(C, C, 212, ang((red - 700) / 1000), ang(red / 1000)); g.lineWidth = 26; g.strokeStyle = '#d4161c'; g.stroke();
    // graduations : une par millier, subdivisions tous les 500 tr/min
    const step = maxK > 12 ? 2 : 1;
    g.fillStyle = g.strokeStyle = this.dark ? '#e8ecf2' : '#111';
    for (let k = 0; k <= maxK * 2; k++) {
      const major = k % 2 === 0, a = ang(k / 2), r0 = major ? 168 : 182, r1 = 200;
      g.lineWidth = major ? 6 : 3; g.beginPath(); g.moveTo(C + Math.cos(a) * r0, C + Math.sin(a) * r0); g.lineTo(C + Math.cos(a) * r1, C + Math.sin(a) * r1); g.stroke();
    }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = FONT(800, 36);
    for (let k = 0; k <= maxK; k += step) { const a = ang(k); g.fillText(String(k), C + Math.cos(a) * 136, C + Math.sin(a) * 136); }
    g.textBaseline = 'alphabetic'; g.font = FONT(600, 20); g.fillText('x1000 tr/min', C, C - 78);
    return cv;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // « gt » : instrument numérique pour moteur thermique : grand compte-tours en arc au centre (aiguille + vitesse), pression de suralimentation
  // à gauche, rapport engagé et accélération latérale à droite, rampe de LED de changement de rapport en haut.
  _baseGT(red, maxK) {
    const c = document.createElement('canvas'); c.width = 768; c.height = 256; const g = c.getContext('2d');
    g.fillStyle = '#04060a'; g.beginPath(); g.roundRect(0, 0, 768, 256, 26); g.fill();
    g.strokeStyle = 'rgba(255,157,46,.5)'; g.lineWidth = 3; g.beginPath(); g.roundRect(3, 3, 762, 250, 24); g.stroke();
    const CX = 384, CY = 148, R = 96, a0 = 150 * DEG, a1 = 390 * DEG;
    g.lineWidth = 14; g.strokeStyle = 'rgba(255,157,46,.14)'; g.beginPath(); g.arc(CX, CY, R, a0, a1); g.stroke();
    g.lineWidth = 14; g.strokeStyle = 'rgba(255,50,30,.5)'; g.beginPath(); g.arc(CX, CY, R, a0 + (a1 - a0) * (red - 1000) / (maxK * 1000), a1); g.stroke();
    g.fillStyle = '#ffb04a'; g.font = FONT(700, 20); g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let k = 0; k <= maxK; k++) {
      const a = a0 + (a1 - a0) * k / maxK, x = CX + Math.cos(a) * (R + 26), y = CY + Math.sin(a) * (R + 26);
      g.fillText(String(k), x, y);
      g.strokeStyle = '#ffb04a'; g.lineWidth = 3; g.beginPath(); g.moveTo(CX + Math.cos(a) * (R - 12), CY + Math.sin(a) * (R - 12)); g.lineTo(CX + Math.cos(a) * (R + 7), CY + Math.sin(a) * (R + 7)); g.stroke();
    }
    g.textBaseline = 'alphabetic';
    g.font = FONT(700, 18); g.fillStyle = 'rgba(255,176,74,.8)'; g.textAlign = 'left'; g.fillText('BOOST', 40, 120); g.textAlign = 'right'; g.fillText('RAPPORT', 728, 120);
    return c;
  }
  _drawGT(v, spec, spd, mph) {
    const g = this.g, e = spec.engine, red = e.redline, maxK = Math.ceil(red / 1000);
    if (!this.base) this.base = this._baseGT(red, maxK);
    g.clearRect(0, 0, 768, 256); g.drawImage(this.base, 0, 0);
    const CX = 384, CY = 148, R = 96, a0 = 150 * DEG, a1 = 390 * DEG, ORG = '#ff9d2e';
    // arc de régime
    const f = clamp(v.rpm / (maxK * 1000), 0, 1), ang = a0 + (a1 - a0) * f;
    const gr = g.createLinearGradient(CX - R, 0, CX + R, 0); gr.addColorStop(0, ORG); gr.addColorStop(0.75, '#ffd21a'); gr.addColorStop(1, '#ff2a1a');
    g.lineWidth = 14; g.strokeStyle = gr; g.beginPath(); g.arc(CX, CY, R, a0, ang); g.stroke();
    g.lineWidth = 4; g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(CX + Math.cos(ang) * (R - 22), CY + Math.sin(ang) * (R - 22)); g.lineTo(CX + Math.cos(ang) * (R + 10), CY + Math.sin(ang) * (R + 10)); g.stroke();
    // vitesse
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = FONT(800, 78); g.fillText(String(Math.round(spd)), CX, CY + 22);
    g.font = FONT(700, 20); g.fillStyle = ORG; g.fillText(mph ? 'MPH' : 'KM/H', CX, CY + 52);
    // LED de changement de rapport
    const fl = clamp((v.rpm / red - 0.78) / 0.2, 0, 1), nLed = 11;
    for (let i = 0; i < nLed; i++) {
      const on = fl > (i + 0.5) / nLed, x = 150 + i * 46.8;
      g.fillStyle = on ? (i < 4 ? '#27e06a' : i < 8 ? '#ffd21a' : '#ff2a1a') : 'rgba(255,157,46,.14)'; g.beginPath(); g.roundRect(x - 15, 14, 30, 12, 5); g.fill();
    }
    // suralimentation (barre) + accélération latérale
    const b = clamp(v.boost || 0, 0, 1);
    g.fillStyle = 'rgba(255,157,46,.14)'; g.fillRect(40, 134, 170, 18); g.fillStyle = b > 0.85 ? '#ff5a3a' : '#38d9ff'; g.fillRect(40, 134, 170 * b, 18);
    g.font = FONT(700, 20); g.textAlign = 'left'; g.fillStyle = ORG; g.fillText(`${(b * 1.1).toFixed(1)} bar`, 40, 182);
    g.fillText(`${Math.abs(v.latG || 0).toFixed(1)} g`, 40, 224);
    // rapport
    const gl = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear);
    g.textAlign = 'right'; g.font = FONT(900, 92); g.fillStyle = v.gear < 0 ? '#ff5547' : ORG; g.fillText(gl, 728, 218);
    // témoins
    g.font = FONT(800, 18); g.textAlign = 'left';
    const lamp = (x, label, on, col) => { g.fillStyle = on ? col : 'rgba(255,157,46,.16)'; g.fillText(label, x, 62); };
    lamp(40, 'ABS', v.assist.abs && v.absActive, ORG); lamp(100, 'TCS', v.assist.tcs && v.tcsActive, ORG); lamp(160, 'PARK', v.input.handbrake > 0.5, '#ff4030'); lamp(236, v.fuelCut ? 'LIM' : '', v.fuelCut, '#ff4030');
  }

  _drawStrip(v, spec, spd, mph) {
    const g = this.g, W = 768, H = 176, e = spec.engine;
    g.clearRect(0, 0, W, H);
    // fond
    g.fillStyle = '#04060a'; g.beginPath(); g.roundRect(0, 0, W, H, 22); g.fill();
    g.strokeStyle = 'rgba(255,157,46,.55)'; g.lineWidth = 3; g.beginPath(); g.roundRect(3, 3, W - 6, H - 6, 20); g.stroke();
    const ORG = '#ff9d2e', CYA = '#38d9ff', DIM = 'rgba(255,157,46,.18)';
    // puissance / récupération : barre centrée à gauche (récupération en cyan vers la gauche, puissance en orange vers la droite)
    const pw = clamp((v.Te || 0) / (e.maxTorque || 1100), -1, 1) * (v.input.throttle > 0.02 || (v.Te || 0) < 0 ? 1 : 0);
    const bx = 30, bw = 210, by = 108, bh = 22, mid = bx + bw * 0.28;
    g.fillStyle = DIM; g.fillRect(bx, by, bw, bh);
    if (pw >= 0) { g.fillStyle = ORG; g.fillRect(mid, by, (bw - (mid - bx)) * pw, bh); } else { g.fillStyle = CYA; g.fillRect(mid + (mid - bx) * pw, by, (mid - bx) * -pw, bh); }
    g.fillStyle = '#0a0c10'; g.fillRect(mid - 2, by - 6, 4, bh + 12);
    g.font = FONT(700, 20); g.textAlign = 'left'; g.fillStyle = CYA; g.fillText('REGEN', bx, 88); g.fillStyle = ORG; g.textAlign = 'right'; g.fillText('POWER', bx + bw, 88);
    // vitesse (centre)
    g.textAlign = 'center'; g.fillStyle = '#fff';
    g.font = FONT(800, 104); g.fillText(String(Math.round(spd)), W / 2 - 6, 118);
    g.font = FONT(700, 24); g.fillStyle = ORG; g.fillText(mph ? 'MPH' : 'KM/H', W / 2 - 6, 154);
    // mode de conduite
    const gl = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : 'D';
    g.font = FONT(900, 64); g.fillStyle = v.gear < 0 ? '#ff5547' : ORG; g.fillText(gl, W / 2 + 150, 124);
    // régime moteur : barre à droite
    const f = clamp(v.rpm / e.redline, 0, 1), rx = 528, rw = 210;
    g.fillStyle = DIM; g.fillRect(rx, by, rw, bh);
    const gr = g.createLinearGradient(rx, 0, rx + rw, 0); gr.addColorStop(0, ORG); gr.addColorStop(0.78, '#ffd21a'); gr.addColorStop(1, '#ff2a1a');
    g.fillStyle = gr; g.fillRect(rx, by, rw * f, bh);
    g.font = FONT(700, 20); g.textAlign = 'left'; g.fillStyle = ORG; g.fillText('MOTEUR', rx, 88); g.textAlign = 'right'; g.fillText(`${(v.rpm / 1000).toFixed(1)} k`, rx + rw, 88);
    // témoins
    const lamp = (x, label, on, col) => { g.font = FONT(800, 20); g.textAlign = 'center'; g.fillStyle = on ? col : 'rgba(255,157,46,.16)'; g.fillText(label, x, 38); };
    lamp(60, 'ABS', v.assist.abs && v.absActive, '#ff9d2e'); lamp(130, 'TCS', v.assist.tcs && v.tcsActive, '#ff9d2e');
    lamp(W - 130, 'PARK', v.input.handbrake > 0.5, '#ff4030'); lamp(W - 60, v.fuelCut ? 'LIM' : '', v.fuelCut, '#ff4030');
  }

  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.tex.dispose(); }
}
