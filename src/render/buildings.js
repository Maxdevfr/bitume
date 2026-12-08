// Tribunes et bâtiment des stands. Repère local commun : x le long de la piste, y en haut, z en s'éloignant de la piste.
// Tous les maillages partagent les matériaux ci-dessous : props.js les fusionne (quelques appels de dessin au total).
import * as THREE from 'three';
import { mulberry32 } from '../util.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const texture = (c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };

/** Spectateurs sur fond transparent : 8 bandes ; en bas les dossiers des sièges (opaques), au-dessus bustes et têtes découpés. */
function peopleCanvas() {
  const W = 2048, H = 1024, RH = H / 8, [c, g] = canvas(W, H), r = mulberry32(31);
  const cols = ['#2b3040', '#3a3d44', '#5f646c', '#b9bbbc', '#1c1e22', '#7d2f2b', '#2f4a72', '#43583f', '#776a57', '#a29d92', '#53343f', '#34383f', '#26282e', '#d6d3cb', '#9c6a2c'];
  const skin = ['#d9ab85', '#c08c66', '#96654a', '#62432f', '#e2bd9c'], hair = ['#1a140f', '#33241a', '#6a4a2a', '#a88a52', '#8d8d8d', '#0e0e10'];
  const seats = ['#27456f', '#27456f', '#7e332e', '#555c68'];
  const pick = (a) => a[(r() * a.length) | 0];
  for (let row = 0; row < 8; row++) {
    const y0 = row * RH, seat = seats[(r() * seats.length) | 0];
    g.fillStyle = '#23262c'; g.fillRect(0, y0 + 94, W, RH - 94);
    for (let x = 4; x < W; x += 56) { g.fillStyle = seat; g.beginPath(); g.roundRect(x, y0 + 68, 46, 56, [12, 12, 2, 2]); g.fill(); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x + 6, y0 + 71, 34, 4); }
    for (let x = 28; x < W - 20; x += 56) {
      if (r() < 0.1) continue;   // siège vide
      const cx = x + (r() - 0.5) * 12, top = y0 + 20 + r() * 16, w = 19 + r() * 6, body = pick(cols), sk = pick(skin), up = r() < 0.09;
      const grd = g.createLinearGradient(cx - w, 0, cx + w, 0); grd.addColorStop(0, body); grd.addColorStop(0.6, body); grd.addColorStop(1, '#14161a');
      g.fillStyle = grd; g.beginPath(); g.moveTo(cx - w, y0 + RH - 8); g.lineTo(cx - w, top + 46);
      g.quadraticCurveTo(cx - w, top + 28, cx - 7, top + 27); g.lineTo(cx + 7, top + 27); g.quadraticCurveTo(cx + w, top + 28, cx + w, top + 46); g.lineTo(cx + w, y0 + RH - 8); g.fill();
      g.strokeStyle = body; g.lineWidth = 9; g.lineCap = 'round';
      if (up) for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx + s * (w - 5), top + 40); g.lineTo(cx + s * (w + 7), top + 6); g.stroke(); g.fillStyle = sk; g.beginPath(); g.arc(cx + s * (w + 8), top + 2, 5, 0, 7); g.fill(); }
      g.fillStyle = sk; g.fillRect(cx - 5, top + 20, 10, 10); g.beginPath(); g.ellipse(cx, top + 14, 11, 13.5, 0, 0, 7); g.fill();
      g.fillStyle = r() < 0.25 ? pick(cols) : pick(hair); g.beginPath(); g.ellipse(cx, top + 9, 12.2, 10, 0, Math.PI, 0); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.beginPath(); g.ellipse(cx + 5, top + 15, 5, 11, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(25,15,10,0.65)'; g.fillRect(cx - 6, top + 12, 3, 3); g.fillRect(cx + 3, top + 12, 3, 3);
    }
  }
  return c;
}

/** Intérieur d'un box : fond sombre, rampes lumineuses, établis, piles de pneus. */
function garageCanvas(emissive) {
  const [c, g] = canvas(512, 256), r = mulberry32(5);
  g.fillStyle = emissive ? '#000' : '#2a2e35'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = emissive ? '#fff1d0' : '#e9eef5'; for (let i = 0; i < 4; i++) g.fillRect(30 + i * 128, 18, 74, 8);
  if (emissive) return c;
  g.fillStyle = '#1a1d22'; g.fillRect(0, 210, 512, 46);
  for (let i = 0; i < 4; i++) {
    const x = i * 128;
    g.fillStyle = ['#a8251f', '#1f4f9a', '#c07a14', '#3c424c'][i]; g.fillRect(x + 12, 150, 66, 62);
    g.fillStyle = 'rgba(0,0,0,0.35)'; for (let k = 0; k < 4; k++) g.fillRect(x + 16, 160 + k * 13, 58, 2);
    g.fillStyle = '#0c0d10'; for (let k = 0; k < 4; k++) { g.beginPath(); g.roundRect(x + 86, 196 - k * 19, 34, 17, 7); g.fill(); }
    g.fillStyle = '#59606c'; g.fillRect(x + 20, 60, 50, 34); g.fillStyle = '#7fd0ff'; g.fillRect(x + 24, 64, 42, 26);
    for (let k = 0; k < 5; k++) { g.fillStyle = r() < 0.5 ? '#444b55' : '#59606c'; g.fillRect(x + 84 + r() * 26, 70 + k * 17, 6 + r() * 20, 5); }
  }
  return c;
}

/** Vitrage : meneaux et reflets ; l'image émissive allume une baie sur deux ou trois la nuit. */
function glassCanvas(emissive) {
  const [c, g] = canvas(512, 128), r = mulberry32(9);
  g.fillStyle = emissive ? '#000' : '#1d3149'; g.fillRect(0, 0, 512, 128);
  if (!emissive) { const s = g.createLinearGradient(0, 0, 0, 128); s.addColorStop(0, 'rgba(180,215,255,0.55)'); s.addColorStop(0.55, 'rgba(120,160,210,0.12)'); s.addColorStop(1, 'rgba(0,0,0,0.25)'); g.fillStyle = s; g.fillRect(0, 0, 512, 128); }
  for (let i = 0; i < 8; i++) {
    if (emissive) { if (r() < 0.55) { g.fillStyle = r() < 0.3 ? '#8f7a55' : '#ffd596'; g.fillRect(i * 64 + 3, 6, 58, 116); } }
    else { g.fillStyle = '#c9ced6'; g.fillRect(i * 64, 0, 3, 128); g.fillRect(i * 64 + 32, 0, 1, 128); }
  }
  if (!emissive) { g.fillStyle = '#c9ced6'; g.fillRect(0, 84, 512, 3); }
  return c;
}

export function buildingMaterials({ steel, concrete, brandCanvas }) {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const glassMap = texture(glassCanvas(false)), glassEm = texture(glassCanvas(true));
  const garageMap = texture(garageCanvas(false)), garageEm = texture(garageCanvas(true));
  return {
    steel, concrete,
    people: std({ map: texture(peopleCanvas()), alphaTest: 0.5, roughness: 0.9 }),
    roof: std({ color: 0xe9ecf1, roughness: 0.42, metalness: 0.3, side: THREE.DoubleSide }),
    white: std({ color: 0xdfe3e9, roughness: 0.55 }),
    dark: std({ color: 0x4a515c, roughness: 0.6, metalness: 0.25 }),
    accent: std({ color: 0xc92f27, roughness: 0.45, metalness: 0.2 }),
    glass: std({ map: glassMap, emissiveMap: glassEm, emissive: new THREE.Color(1, 0.82, 0.55), emissiveIntensity: 0, roughness: 0.12, metalness: 0.65 }),
    garage: std({ map: garageMap, emissiveMap: garageEm, emissive: new THREE.Color(1, 0.9, 0.72), emissiveIntensity: 0, roughness: 0.85 }),
    fascia: [0, 3, 5].map((i) => { const t = texture(brandCanvas(i, 1024, 96)); return std({ map: t, roughness: 0.6 }); }),
  };
}

function box(g, mat, w, h, d, x, y, z, cast = false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; g.add(m); return m;
}
/** Barre entre deux points du plan (z, y), à l'abscisse x. */
function strut(g, mat, x, z0, y0, z1, y1, t = 0.14) {
  const m = box(g, mat, t, t, Math.hypot(z1 - z0, y1 - y0), x, (y0 + y1) / 2, (z0 + z1) / 2);
  m.rotation.x = -Math.atan2(y1 - y0, z1 - z0);
  return m;
}
/** Profil dessiné dans le plan (z, y), extrudé le long de x. Indexé pour pouvoir être fusionné. */
function extrudeX(g, mat, pts, len, x, cast = false) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2); geo.translate(len / 2, 0, 0);   // (z, y, profondeur) → x = −profondeur
  geo.setIndex([...Array(geo.attributes.position.count).keys()]);
  const m = new THREE.Mesh(geo, mat); m.position.x = x; m.castShadow = cast; m.receiveShadow = true; g.add(m); return m;
}
/** Panneau vertical tourné vers la piste, texture répétée tous les `tile` mètres, bande [v0, v1] de l'image. */
function panel(g, mat, w, h, x, y, z, tile, v0 = 0, v1 = 1, u0 = 0) {
  const geo = new THREE.PlaneGeometry(w, h), uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile + u0, v0 + uv.getY(i) * (v1 - v0));
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = Math.PI; m.receiveShadow = true; g.add(m); return m;
}

export function grandstand(len, M, rnd, brand = 0) {
  const g = new THREE.Group();
  const TIERS = 10, D = 1.35, R = 0.62, BASE = 1.5;
  const floor = (k) => BASE + k * R, depth = TIERS * D, topY = floor(TIERS - 1);
  // socle et mur de fond (descendent sous le sol : pas de vide quand le terrain est en pente)
  box(g, M.concrete, len, BASE + 3, 0.4, 0, (BASE - 3) / 2, -0.2, true);
  panel(g, M.fascia[brand % 3], len, 0.85, 0, BASE - 0.62, -0.41, 14);
  box(g, M.white, len, topY + 5.2, 0.35, 0, (topY + 5.2) / 2 - 3, depth + 0.2, true);
  // gradins : un seul profil en escalier, flancs pleins compris
  const prof = [[0, -3]];
  for (let k = 0; k < TIERS; k++) prof.push([k * D, floor(k)], [(k + 1) * D, floor(k)]);
  prof.push([depth, -3]);
  extrudeX(g, M.concrete, prof, len, 0, true);
  // public par blocs, séparés par des escaliers
  const blocks = Math.max(1, Math.round(len / 18)), bw = len / blocks, AISLE = 1.3;
  for (let k = 0; k < TIERS; k++) {
    for (let b = 0; b < blocks; b++) {
      const x = -len / 2 + (b + 0.5) * bw, band = (k * 3 + b) % 8;
      panel(g, M.people, bw - AISLE, 1.18, x, floor(k) + 0.59, k * D + 0.55, 18, 1 - (band + 1) / 8, 1 - band / 8, rnd());
    }
  }
  for (let b = 0; b <= blocks; b++) {
    const x = Math.max(-len / 2 + 0.35, Math.min(len / 2 - 0.35, -len / 2 + b * bw));
    for (let k = 0; k < TIERS; k++) box(g, M.white, 0.62, R / 2, D / 2, x, floor(k) + R / 4, k * D + D * 0.75);
    strut(g, M.steel, x, 0.1, floor(0) + 1.0, depth - D, topY + 1.0, 0.07);   // main courante
    for (let k = 0; k < TIERS; k += 3) box(g, M.steel, 0.07, 1.0, 0.07, x, floor(k) + 0.5, k * D + 0.1);
  }
  // garde-corps de premier rang
  for (const y of [0.55, 1.0]) box(g, M.steel, len, 0.06, 0.06, 0, BASE + y, -0.2);
  for (let x = -len / 2; x <= len / 2; x += 2) box(g, M.steel, 0.06, 1.0, 0.06, x, BASE + 0.5, -0.2);
  // toit courbe en porte-à-faux : poteaux à l'arrière seulement, rien devant le public
  const front = 2.2, back = depth + 1.4, yBack = topY + 4.3;
  const yAt = (u) => yBack + Math.sin(u * Math.PI * 0.62) * 1.7;   // u : 0 à l'arrière, 1 au bord avant
  const upper = [], under = [];
  for (let i = 0; i <= 12; i++) { const u = i / 12, z = back + (front - back) * u; upper.push([z, yAt(u) + 0.22]); under.unshift([z, yAt(u)]); }
  extrudeX(g, M.roof, [...upper, ...under], len + 2, 0, true);
  box(g, M.dark, len + 2, 0.55, 0.18, 0, yAt(1) + 0.05, front);
  panel(g, M.fascia[(brand + 1) % 3], len + 2, 0.48, 0, yAt(1) + 0.05, front - 0.1, 12);
  const bays = Math.max(1, Math.round(len / 9));
  for (let i = 0; i <= bays; i++) {
    const x = -len / 2 + i * len / bays;
    box(g, M.dark, 0.3, yBack + 3, 0.34, x, (yBack - 3) / 2, depth + 0.55);
    for (let j = 0; j < 4; j++) {
      const u0 = j / 4, u1 = (j + 1) / 4, z0 = back + (front - back) * u0, z1 = back + (front - back) * u1;
      strut(g, M.dark, x, z0, yAt(u0) - 0.12, z1, yAt(u1) - 0.12, 0.2);   // poutre sous la toiture
    }
    strut(g, M.dark, x, depth + 0.5, yBack - 2.4, back + (front - back) * 0.4, yAt(0.4) - 0.15);   // contrefiche
  }
  return g;
}

export function pitBuilding(M, len = 150) {
  const g = new THREE.Group(), BAY = 6, n = Math.round(len / BAY), z0 = -8, z1 = 8;
  // rez-de-chaussée : boxes en retrait, piliers, portes à lames plus ou moins ouvertes
  panel(g, M.garage, len, 4.0, 0, 2.0, z0 + 3.2, 4 * BAY);
  box(g, M.white, len, 7.6, z1 - z0 - 3.2, 0, 0.8, (z0 + 3.2 + z1) / 2 + 0.02, true);
  box(g, M.concrete, len, 0.24, 3.4, 0, 0.02, z0 + 1.6);
  const rnd = mulberry32(41);
  for (let i = 0; i <= n; i++) box(g, M.white, 0.55, 4.0, 3.3, -len / 2 + i * len / n, 2.0, z0 + 1.65, true);
  for (let i = 0; i < n; i++) {
    const x = -len / 2 + (i + 0.5) * len / n, w = len / n - 0.55, open = rnd() < 0.25 ? 2.0 + rnd() : 3.45;
    box(g, M.dark, w, 4.0 - open, 0.12, x, open + (4.0 - open) / 2, z0 + 0.5);
    for (let y = open + 0.2; y < 3.9; y += 0.22) box(g, M.steel, w, 0.04, 0.05, x, y, z0 + 0.43);
    box(g, i % 3 ? M.white : M.accent, 1.1, 0.5, 0.08, x, 3.72, z0 + 0.38);
  }
  // dalle formant balcon, étage vitré en retrait, garde-corps
  box(g, M.concrete, len + 1, 0.55, 17.4, 0, 4.27, -0.7, true);
  box(g, M.accent, len + 1, 0.2, 0.12, 0, 4.2, -9.45);
  panel(g, M.glass, len, 3.7, 0, 6.4, z0 + 0.55, 12);
  box(g, M.white, len, 3.7, z1 - z0 - 0.7, 0, 6.4, (z0 + 0.7 + z1) / 2, true);
  for (let x = -len / 2; x <= len / 2; x += 3) box(g, M.white, 0.12, 3.7, 0.2, x, 6.4, z0 + 0.45);
  for (let x = -len / 2; x <= len / 2; x += 2) box(g, M.steel, 0.07, 1.05, 0.07, x, 5.07, -9.25);
  box(g, M.steel, len, 0.08, 0.1, 0, 5.62, -9.25);
  // toiture débordante inclinée et équipements
  extrudeX(g, M.roof, [[-10.6, 9.05], [-10.4, 8.88], [8.4, 8.2], [8.4, 8.7], [-1, 9.4]], len + 2, 0, true);
  for (let x = -len / 2 + 9; x < len / 2 - 9; x += 15) { box(g, M.concrete, 3.2, 1.3, 2.4, x, 9.65, 3.6, true); box(g, M.dark, 2.6, 0.12, 1.8, x, 10.36, 3.6); }
  // tour de contrôle
  const tx = len / 2 + 5;
  const cyl = (mat, r0, r1, h, y, seg = 28) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), mat); m.position.set(tx, y, 0); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  cyl(M.white, 3.4, 3.8, 17, 5.5);
  cyl(M.dark, 5.4, 4.0, 0.9, 14.4);
  const glass = cyl(M.glass, 5.7, 5.2, 3.4, 16.5); const uv = glass.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 3);
  cyl(M.roof, 4.2, 6.4, 0.7, 18.55);
  cyl(M.steel, 0.07, 0.1, 6, 21.9, 8);
  return g;
}

// ---- maisons à pignons (instanciées, gabarit 1 × 1 × 1) -------------------------------------------------------------------
function tilesTexture() {
  const [c, g] = canvas(256, 256), r = mulberry32(12);
  for (let row = 0; row < 16; row++) for (let x = (row % 2) * -8; x < 256; x += 16) {
    const v = 170 + r() * 75; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, row * 16, 15, 15);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, row * 16 + 12, 15, 3);
  }
  const t = texture(c); t.repeat.set(5, 5); return t;
}
export function houseParts() {
  const prism = (pts, len) => {
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), { depth: len, bevelEnabled: false });
    geo.rotateY(-Math.PI / 2); geo.translate(len / 2, 0, 0); return geo;
  };
  const gable = prism([[-0.5, 0], [0.5, 0], [0, 0.94]], 0.998);
  const uv = gable.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.01, 0.01);   // enduit uni (coin de la façade)
  const roof = prism([[-0.6, -0.17], [0, 0.96], [0.6, -0.17], [0.6, -0.04], [0, 1.1], [-0.6, -0.04]], 1.14);
  const chimney = new THREE.BoxGeometry(1, 1, 1); chimney.translate(0, 0.5, 0);
  return { gable, roof, chimney, roofMat: new THREE.MeshStandardMaterial({ map: tilesTexture(), roughness: 0.82 }) };
}

// ---- éoliennes : pale profilée et vrillée, mât et nacelle arrondis ----------------------------------------------------------
export function bladeGeometry(len = 34) {
  const geo = new THREE.BoxGeometry(1, 1, 1, 4, 14, 1), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getY(i) + 0.5;                                    // 0 à l'emplanture, 1 en bout de pale
    const chord = u < 0.18 ? 1.3 + u * 9 : 2.92 * (1 - (u - 0.18) * 1.05), thick = 0.9 * (1 - u) * (1 - u) + 0.09;
    const x = p.getX(i), z = p.getZ(i) * thick * (1 - Math.abs(x) * 1.6), twist = 0.42 * (1 - u) * (1 - u), cx = (x - 0.18) * chord;
    p.setXYZ(i, cx * Math.cos(twist) - z * Math.sin(twist), u * len, cx * Math.sin(twist) + z * Math.cos(twist));
  }
  geo.computeVertexNormals();
  return geo;
}
export function turbine(mat, blade) {
  const mesh = (g, x, y, z) => { const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); return m; };
  const tower = mesh(new THREE.CylinderGeometry(1.0, 1.9, 68, 32), 0, 34, 0); tower.castShadow = true;
  const body = new THREE.CapsuleGeometry(1.55, 4.6, 8, 24); body.rotateX(Math.PI / 2);
  const nacelle = mesh(body, 0, 69, -0.4);
  const hub = new THREE.Group(); hub.position.set(0, 69, 4.2);
  const nose = new THREE.SphereGeometry(1.25, 24, 16); nose.scale(1, 1, 1.5);
  hub.add(mesh(nose, 0, 0, 0));
  for (let b = 0; b < 3; b++) { const arm = new THREE.Group(); arm.add(mesh(blade, 0, 0.8, 0)); arm.rotation.z = b * (Math.PI * 2 / 3); hub.add(arm); }
  const g = new THREE.Group(); g.add(tower, nacelle, hub);
  return { group: g, hub };
}
