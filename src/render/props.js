// Décor du circuit : portique avec feux de départ, tribunes, stands, panneaux sponsors, bâches, murs de pneus, cônes,
// postes de commissaires, passerelle, village, éoliennes, phare. Tout est généré (textures dessinées, géométries simples).
import * as THREE from 'three';
import { grandstand, pitBuilding, buildingMaterials, houseParts, turbine, bladeGeometry } from './buildings.js';
import { mulberry32, clamp, smoothstep } from '../util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ------------------------------------------------------------------------------------------------------------------------------
// Textures dessinées
// ------------------------------------------------------------------------------------------------------------------------------
const BRANDS = [
  ['TURBO', '#ff9d00', '#ff4d00', '#ffffff', 'ÉNERGIE'], ['VITESSE', '#1b6dff', '#0a2a7a', '#ffffff', 'PNEUS'], ['ASPHALTE', '#12b76a', '#055a34', '#ffffff', 'MOTEURS'],
  ['NITRO', '#e11d2e', '#6f0a12', '#fff4d6', 'CARBURANTS'], ['APEX', '#161b26', '#3a4457', '#ffd23f', 'RACING'], ['BITUME', '#8b5cf6', '#33188a', '#ffffff', 'SÉRIE'], ['ÉCLAIR', '#facc15', '#b07a04', '#14181f', 'BATTERIES'],
];
function brandCanvas(i, w, h) {
  const [name, c1, c2, fg, sub] = BRANDS[i % BRANDS.length];
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.12)'; for (let k = -2; k < 14; k++) { g.beginPath(); g.moveTo(k * w / 9, 0); g.lineTo(k * w / 9 + w * 0.08, 0); g.lineTo(k * w / 9 + w * 0.08 - h * 0.7, h); g.lineTo(k * w / 9 - h * 0.7, h); g.fill(); }
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, h * 0.86, w, h * 0.14); g.fillStyle = fg; g.fillRect(0, h * 0.84, w, h * 0.025);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `italic 900 ${h * 0.5}px Orbitron, Rajdhani, sans-serif`; g.lineWidth = h * 0.035; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.strokeText(name, w / 2, h * 0.43); g.fillStyle = fg; g.fillText(name, w / 2, h * 0.43);
  g.font = `700 ${h * 0.1}px Rajdhani, sans-serif`; g.fillStyle = fg; g.fillText(sub + '  ·  ' + 'SAISON 2026', w / 2, h * 0.93);
  return c;
}
function tex(canvas, repeat = false, aniso = 8) {
  const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function facadeCanvas(kind) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#efe6d3'; g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const x = 60 + i * 150, y = 40 + j * 110; g.fillStyle = '#e8dcc3'; g.fillRect(x - 6, y - 6, 56, 76); g.fillStyle = '#28384a'; g.fillRect(x, y, 44, 64); g.fillStyle = 'rgba(190,220,255,0.35)'; g.fillRect(x, y, 44, 22); g.fillStyle = '#8a5a3a'; g.fillRect(x - 8, y + 64, 60, 7); }
  return c;
}
function windowsEmissive(kind) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#ffd596';
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2 === 0) g.fillRect(60 + i * 150, 40 + j * 110, 44, 64);
  return c;
}
function tireCanvas() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d'); const r = mulberry32(5);
  g.fillStyle = '#16171a'; g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 3; k++) {
    const y = k * 85.3;
    const gr = g.createLinearGradient(0, y, 0, y + 85); gr.addColorStop(0, '#2a2c31'); gr.addColorStop(0.5, '#15161a'); gr.addColorStop(1, '#0b0c0e'); g.fillStyle = gr; g.fillRect(0, y + 3, 256, 79);
    g.fillStyle = '#0a0a0c'; g.fillRect(0, y, 256, 5);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${0.04 + r() * 0.06})`; g.fillRect(r() * 256, y + 10 + r() * 60, 2 + r() * 8, 1.5); }
    if (k === 1) { g.fillStyle = '#e8e9ee'; g.fillRect(0, y + 38, 256, 7); }
  }
  return c;
}

// ------------------------------------------------------------------------------------------------------------------------------
export function buildProps(world, scene) {
  const tr = world.track, group = new THREE.Group();
  const g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 };
  const rnd = mulberry32(777);
  const place = (s, u) => {
    const sw = ((s % tr.length) + tr.length) % tr.length;
    const p = tr.at(sw); const i = Math.floor(sw / tr.ds) % tr.n; const nl = tr.nrm(i);
    const x = p[0] + nl[0] * u, z = p[1] + nl[1] * u;
    world.ground(x, z, g);
    return { x, z, y: g.h, heading: p[3], i, ty: p[2] };
  };
  const steel = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.6, roughness: 0.45 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xaeb2b8, roughness: 0.88 });
  const dyn = { windows: [], blades: [], lighthouse: null, startLights: [] };
  const keep = new Set();   // objets animés : exclus de la fusion
  const colliders = [];

  // ---- portique de départ avec feux ------------------------------------------------------------------------------------------
  {
    const hw = tr.halfW[0] + 2.2;
    const pL = place(0, hw), pR = place(0, -hw), pC = place(0, 0);
    const baseY = Math.max(pL.y, pR.y);
    for (const p of [pL, pR]) { const col = new THREE.Mesh(new THREE.BoxGeometry(0.8, 8.4, 0.8), steel); col.position.set(p.x, p.y + 4.2, p.z); col.castShadow = true; group.add(col); colliders.push([p.x, p.z, 0.5, 9]); }
    const span = hw * 2 + 0.8, bh = baseY + 8.2;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 1.7, 1.1), steel); beam.position.set(pC.x, bh, pC.z); beam.rotation.y = pC.heading; beam.castShadow = true; group.add(beam);
    // treillis léger sous la poutre
    const truss = new THREE.Mesh(new THREE.BoxGeometry(span, 0.12, 0.12), steel); truss.position.set(pC.x, bh - 1.1, pC.z); truss.rotation.y = pC.heading; group.add(truss);
    const banner = new THREE.MeshBasicMaterial({ map: tex(brandCanvas(5, 1024, 128)), toneMapped: false });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(span - 4, 1.4), banner);
    const nx = Math.sin(pC.heading), nz = Math.cos(pC.heading);
    for (const side of [1, -1]) { const s2 = sign.clone(); s2.position.set(pC.x + nx * 0.58 * side, bh + 0.1, pC.z + nz * 0.58 * side); s2.rotation.y = pC.heading + (side > 0 ? 0 : Math.PI); group.add(s2); }
    // 5 feux de départ (face aux pilotes qui arrivent : côté « derrière » la ligne, soit -forward)
    const lightGeo = new THREE.CircleGeometry(0.34, 20);
    for (let k = 0; k < 5; k++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x2b0a0a, toneMapped: false });
      const l = new THREE.Mesh(lightGeo, m);
      const off = (k - 2) * 1.2;
      l.position.set(pC.x - nx * 0.6 + Math.cos(pC.heading) * off, bh - 0.35, pC.z - nz * 0.6 - Math.sin(pC.heading) * off);
      l.rotation.y = pC.heading + Math.PI; group.add(l); dyn.startLights.push(m);
    }
  }

  // ---- tribunes -------------------------------------------------------------------------------------------------------------
  const M = buildingMaterials({ steel, concrete, brandCanvas });
  const flagMats = BRANDS.map((b) => new THREE.MeshBasicMaterial({ color: b[1], side: THREE.DoubleSide }));
  world.def.stands.forEach(([s0, len], n) => {
    const mid = s0 + len / 2, i = Math.floor(mid / tr.ds);
    const p = place(mid, (tr.wallL[i] < 1e8 ? tr.wallL[i] : tr.halfW[i] + 11) + 4);   // premier rang ; les gradins montent en s'éloignant
    const st = grandstand(len, M, rnd, n);
    for (let k = 0; k < len / 15; k++) { const x = -len / 2 + 7 + k * 15; const f = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), flagMats[(k + s0) % 7]); f.position.set(x + 0.8, 14.2, 13.6); st.add(f); const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.4, 6), steel); pole.position.set(x, 13, 13.6); st.add(pole); }
    st.position.set(p.x, p.y, p.z); st.rotation.y = p.heading + Math.PI / 2;
    group.add(st);
  });

  // ---- stands (bâtiment avec fenêtres éclairées la nuit) ----------------------------------------------------------------------
  {
    const P = { s: 190, side: 1, off: 32, ...world.def.pit };
    const i = Math.floor(P.s / tr.ds), wall = P.side > 0 ? tr.wallL[i] : tr.wallR[i];
    const p = place(P.s, P.side * ((wall < 1e8 ? wall : tr.halfW[i] + 11) + P.off));
    const pit = pitBuilding(M);
    pit.position.set(p.x, p.y, p.z); pit.rotation.y = p.heading - Math.PI / 2 + (P.side > 0 ? Math.PI : 0); group.add(pit);
    dyn.windows.push(M.glass, M.garage);
  }

  // ---- panneaux sponsors : deux faces, portique de support, face aux pilotes qui arrivent -----------------------------------------------
  {
    const spots = world.def.boards;
    spots.forEach(([s, side], k) => {
      const i = Math.floor(s / tr.ds);
      const wall = side > 0 ? tr.wallL[i] : tr.wallR[i];
      const p = place(s, side * ((wall < 1e8 ? wall : tr.halfW[i] + 11) + 6.5));
      const w = 20, h = 5;
      const mat = new THREE.MeshBasicMaterial({ map: tex(brandCanvas(k, 1024, 256)), toneMapped: false });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, h + 0.5, 0.25), steel); frame.position.set(0, h / 2 + 2.2, -0.14);
      board.position.set(0, h / 2 + 2.2, 0.01);
      const grp = new THREE.Group(); grp.add(frame, board);
      const back = board.clone(); back.rotation.y = Math.PI; back.position.z = -0.29; grp.add(back);
      for (const sx of [-w / 3, w / 3]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.7, 0.35), steel); post.position.set(sx, 1.35, -0.1); grp.add(post); colliders.push([p.x + Math.cos(p.heading) * sx, p.z - Math.sin(p.heading) * sx, 0.3, 3]); }
      grp.position.set(p.x, p.y, p.z); grp.rotation.y = p.heading + Math.PI;   // le recto regarde les voitures qui arrivent
      group.add(grp);
    });
  }

  // ---- bâches publicitaires derrière la glissière du mur de gauche (ligne droite) ---------------------------------------------------------
  {
    const pos = [], uvs = [], idx = []; let v = 0, prev = -1;
    const [b0, b1] = world.def.banners || [125, 975];
    for (let i = Math.floor(b0 / tr.ds); i <= Math.floor(b1 / tr.ds); i++) {
      if (tr.wallL[i] > 1e8) { prev = -1; continue; }
      const u = tr.wallL[i] + 0.3; const nl = tr.nrm(i);
      const x = tr.x[i] + nl[0] * u, z = tr.z[i] + nl[1] * u; world.ground(x, z, g);
      pos.push(x, g.h + 0.95, z, x, g.h + 2.5, z); uvs.push(i * tr.ds / 36, 0, i * tr.ds / 36, 1);
      if (prev >= 0) idx.push(prev, prev + 1, v, prev + 1, v + 1, v);   // face vers la piste
      prev = v; v += 2;
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    // bandeau répété : 3 marques côte à côte
    const c = document.createElement('canvas'); c.width = 2048; c.height = 128; const cx = c.getContext('2d');
    [2, 0, 1, 4, 3, 6].forEach((b, k) => cx.drawImage(brandCanvas(b, 682, 128), k * 341.33, 0, 341.33, 128));
    const bt = tex(c, true); bt.wrapT = THREE.ClampToEdgeWrapping;
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: bt, side: THREE.DoubleSide, toneMapped: false }));
    group.add(mesh);
  }

  // ---- murs de pneus à l'extérieur des virages serrés (le mur physique est derrière) --------------------------------------------------
  {
    const stacks = [];
    for (let i = 0; i < tr.n && !world.def.trackside; i += 1) {   // sinon : vrais pneus 3D (trackside.js)
      for (const side of [1, -1]) {
        const W = side > 0 ? tr.wallL[i] : tr.wallR[i];
        if (W > 1e8) continue;
        const outside = side > 0 ? tr.curv[i] < -1 / 90 : tr.curv[i] > 1 / 90;
        if (!outside) continue;
        if (i % 1 !== 0) continue;
        const nl = tr.nrm(i);
        for (let row = 0; row < 2; row++) {
          const u = side * (W + 0.5 + row * 0.62 + (rnd() - 0.5) * 0.08);
          const x = tr.x[i] + nl[0] * u, z = tr.z[i] + nl[1] * u; world.ground(x, z, g);
          stacks.push([x, g.h, z, 0.9 + (rnd() < 0.5 ? 0 : 0.45) + (row ? 0 : 0.2), rnd() * 6.28]);
        }
      }
    }
    if (stacks.length) {
      const cg = new THREE.CylinderGeometry(0.36, 0.38, 1, 12, 1); cg.translate(0, 0.5, 0);
      const tm = new THREE.MeshStandardMaterial({ map: tex(tireCanvas(), true), roughness: 0.92 });
      const inst = new THREE.InstancedMesh(cg, tm, stacks.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pp = new THREE.Vector3(), sc = new THREE.Vector3();
      stacks.forEach(([x, y, z, h, a], k) => { q.setFromAxisAngle(up, a); sc.set(1, h, 1); m4.compose(pp.set(x, y, z), q, sc); inst.setMatrixAt(k, m4); });
      inst.castShadow = true; inst.frustumCulled = false; group.add(inst);
    }
  }

  // ---- cônes (sorties de virage et chicanes) -------------------------------------------------------------------------------------------
  {
    const cones = [];
    for (let i = 0; i < tr.n; i += 9) {
      const k = Math.abs(tr.curv[i]), kn = Math.abs(tr.curv[(i + 12) % tr.n]);
      if (k > 1 / 70 && kn < k * 0.6) {   // sortie de virage
        const side = tr.curv[i] > 0 ? -1 : 1;                       // côté extérieur
        const nl = tr.nrm(i); const u = side * (tr.halfW[i] + 1.9);
        for (let c = 0; c < 4; c++) { const uu = u + (rnd() - 0.5) * 0.6, ii = (i + c * 3) % tr.n; const nn = tr.nrm(ii); const x = tr.x[ii] + nn[0] * (side * (tr.halfW[ii] + 1.9) + (rnd() - 0.5) * 0.6), z = tr.z[ii] + nn[1] * (side * (tr.halfW[ii] + 1.9) + (rnd() - 0.5) * 0.6); world.ground(x, z, g); cones.push([x, g.h, z]); }
      }
    }
    if (cones.length) {
      const cg = new THREE.ConeGeometry(0.2, 0.7, 10); cg.translate(0, 0.35, 0);
      const col = []; const pa = cg.attributes.position; for (let i = 0; i < pa.count; i++) { const y = pa.getY(i); col.push(...(y > 0.22 && y < 0.4 ? [0.95, 0.95, 0.95] : [1.0, 0.36, 0.05])); }
      cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const inst = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), cones.length);
      const m4 = new THREE.Matrix4(), id = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), pp = new THREE.Vector3();
      cones.forEach(([x, y, z], k) => { m4.compose(pp.set(x, y, z), id, s1); inst.setMatrixAt(k, m4); });
      inst.castShadow = true; group.add(inst);
    }
  }

  // ---- postes de commissaires + drapeaux --------------------------------------------------------------------------------------------------
  {
    const hut = new THREE.BoxGeometry(2.2, 2.2, 2.2); hut.translate(0, 1.1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xf2f2f4, roughness: 0.7 });
    const flagMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide });
    const postRoofMat = new THREE.MeshStandardMaterial({ color: 0xd9301f, roughness: 0.6 });
    for (let s = 420; s < tr.length - 200; s += 480) {
      const i = Math.floor(s / tr.ds), side = (Math.floor(s / 480) % 2) ? 1 : -1;
      const wall = side > 0 ? tr.wallL[i] : tr.wallR[i];
      const p = place(s, side * ((wall < 1e8 ? wall : tr.halfW[i] + 11) + 3.2));
      const h = new THREE.Mesh(hut, mat); h.position.set(p.x, p.y, p.z); h.rotation.y = p.heading; h.castShadow = true; group.add(h);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.18, 2.8), postRoofMat); roof.position.set(p.x, p.y + 2.3, p.z); roof.rotation.y = p.heading; group.add(roof);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.6, 6), steel); pole.position.set(p.x + 1.4, p.y + 2.3, p.z); group.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.85), flagMat); flag.position.set(p.x + 2.05, p.y + 4.1, p.z); flag.rotation.y = p.heading; group.add(flag);
      colliders.push([p.x, p.z, 1.5, 3]);
    }
  }

  // ---- passerelle en forme de pneu (repère célèbre de la Sarthe, marque inventée) ----------------------------------------------------------------
  if (world.def.bridge === 'tyre') {
    const s = world.def.bridgeS, i = Math.floor(s / tr.ds), R = Math.max(tr.wallL[i], tr.wallR[i]) + 2.5;
    const c = place(s, 0), arch = new THREE.Group();
    const rubber = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.75 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xf3c212, roughness: 0.5 });
    const tube = new THREE.Mesh(new THREE.TorusGeometry(R, 2.1, 14, 56, Math.PI), rubber); tube.castShadow = true; arch.add(tube);
    for (const z of [-2.0, 2.0]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(R - 0.2, 0.28, 6, 56, Math.PI), yellow); ring.position.z = z; arch.add(ring); }
    const sign = new THREE.MeshBasicMaterial({ map: tex(brandCanvas(1, 1024, 192)), toneMapped: false });
    for (const sd of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.1), sign); b.position.set(0, R, sd * 2.35); b.rotation.y = sd > 0 ? 0 : Math.PI; arch.add(b);
    }
    arch.position.set(c.x, c.y - 0.5, c.z); arch.rotation.y = c.heading; group.add(arch);
    for (const sd of [-1, 1]) { const p = place(s, sd * R); colliders.push([p.x, p.z, 2.2, 6]); }
  } else {
  // ---- passerelle piétonne au-dessus de la ligne droite ------------------------------------------------------------------------------------------
    const s = world.def.bridgeS, i = Math.floor(s / tr.ds), hwA = tr.halfW[i] + 17.5;
    const pL = place(s, hwA), pR = place(s, -hwA), pC = place(s, 0);
    const deckY = Math.max(pL.y, pR.y, pC.y) + 7.2, len = hwA * 2;
    const nx = Math.sin(pC.heading), nz = Math.cos(pC.heading);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.5, 3.4), concrete); deck.position.set(pC.x, deckY, pC.z); deck.rotation.y = pC.heading; deck.castShadow = true; group.add(deck);
    for (const sd of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 1.4, 0.14), steel); rail.position.set(pC.x + nx * 1.6 * sd, deckY + 0.95, pC.z + nz * 1.6 * sd); rail.rotation.y = pC.heading; group.add(rail);
    }
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.55, 1.35), new THREE.MeshBasicMaterial({ map: tex(brandCanvas(1, 1024, 192)), toneMapped: false, side: THREE.DoubleSide }));
    banner.position.set(pC.x + nx * 1.72, deckY + 0.95, pC.z + nz * 1.72); banner.rotation.y = pC.heading + Math.PI; group.add(banner);
    for (const p of [pL, pR]) { const pil = new THREE.Mesh(new THREE.BoxGeometry(1.6, deckY - p.y, 2.2), concrete); pil.position.set(p.x, (deckY + p.y) / 2 - 0.2, p.z); pil.rotation.y = pC.heading; pil.castShadow = true; group.add(pil); colliders.push([p.x, p.z, 1.1, 9]); }
  }

  const distToTrack = (x, z) => { let best = 1e18; for (let i = 0; i < tr.n; i += 3) { const dx = tr.x[i] - x, dz = tr.z[i] - z; const d = dx * dx + dz * dz; if (d < best) best = d; } return Math.sqrt(best); };
  // ---- scènes lointaines : village, éoliennes, phare ------------------------------------------------------------------------------------------
  const spots = (count, o) => {
    const out = [], tmp = { h: 0, nx: 0, ny: 1, nz: 0 }, q = {};
    for (let tries = 0; tries < 8000 && out.length < count; tries++) {
      const x = (rnd() - 0.5) * (o.range || 3600), z = (rnd() - 0.5) * (o.range || 3600);
      world.terrain.sample(x, z, tmp);
      if (tmp.h < o.minH || tmp.h > o.maxH || tmp.ny < o.flat) continue;
      const dT = distToTrack(x, z); if (dT < o.minD || dT > o.maxD) continue;
      if (out.some(([a, b]) => Math.hypot(a - x, b - z) < o.spacing)) continue;
      out.push([x, z, tmp.h]);
    }
    return out;
  };
  // village : maisons à toit en tuiles, quelques cheminées
  {
    const V = world.def.village || { minH: 10, maxH: 45, count: 3 };
    const centers = spots(V.count, { minH: V.minH, maxH: V.maxH, flat: 0.985, minD: 150, maxD: 800, spacing: 500, range: world.def.relief && world.def.relief.size - 700 });
    const houses = [];
    const tmp = { h: 0, nx: 0, ny: 1, nz: 0 };
    for (const [cx, cz] of centers) for (let k = 0; k < 18; k++) {
      const a = rnd() * 6.28, d = 12 + rnd() * 70, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      world.terrain.sample(x, z, tmp); if (tmp.h < 6 || tmp.ny < 0.97) continue;
      if (distToTrack(x, z) < 110) continue;
      houses.push([x, tmp.h, z, 7 + rnd() * 6, 5.5 + rnd() * 4, 4.5 + rnd() * 3.5, rnd() * 3.14, rnd()]);
      world.addCollider(x, z, 5, 6);
    }
    if (houses.length) {
      const fac = tex(facadeCanvas('house')); fac.wrapS = fac.wrapT = THREE.RepeatWrapping;
      const em = tex(windowsEmissive('house'));
      const wallMat = new THREE.MeshStandardMaterial({ map: fac, emissiveMap: em, emissive: new THREE.Color(1, 0.78, 0.45), emissiveIntensity: 0, roughness: 0.85 });
      const bg = new THREE.BoxGeometry(1, 1, 1); bg.translate(0, 0.5, 0);
      const walls = new THREE.InstancedMesh(bg, wallMat, houses.length);
      const H = houseParts();
      const roofs = new THREE.InstancedMesh(H.roof, H.roofMat, houses.length);
      const gables = new THREE.InstancedMesh(H.gable, wallMat, houses.length);
      const chimneys = new THREE.InstancedMesh(H.chimney, new THREE.MeshStandardMaterial({ color: 0x9a6a55, roughness: 0.9 }), houses.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pp = new THREE.Vector3(), col = new THREE.Color();
      houses.forEach(([x, y, z, w, d, h, a, c], k) => {
        q.setFromAxisAngle(up, a);
        m4.compose(pp.set(x, y - 0.4, z), q, sc.set(w, h, d)); walls.setMatrixAt(k, m4);
        col.setHSL(0.09 + c * 0.05, 0.25 + c * 0.2, 0.78 - c * 0.12); walls.setColorAt(k, col);
        col.setHSL(0.09 + c * 0.05, 0.25 + c * 0.2, 0.78 - c * 0.12); gables.setColorAt(k, col);
        const rh = 2.1 + c * 1.1;
        m4.compose(pp.set(x, y - 0.4 + h, z), q, sc.set(w, rh, d)); roofs.setMatrixAt(k, m4); gables.setMatrixAt(k, m4);
        col.setHSL(0.02 + c * 0.04, 0.5, 0.4 + c * 0.12); roofs.setColorAt(k, col);
        const off = w * (c > 0.5 ? 0.28 : -0.28);
        m4.compose(pp.set(x + Math.cos(a) * off, y - 0.4 + h, z - Math.sin(a) * off), q, sc.set(0.8, rh + 0.9, 0.7)); chimneys.setMatrixAt(k, m4);
      });
      walls.castShadow = roofs.castShadow = chimneys.castShadow = true; walls.receiveShadow = true;
      group.add(walls, roofs, gables, chimneys); dyn.windows.push(wallMat);
    }
  }
  // éoliennes
  {
    const sites = spots(world.def.turbines ?? 6, { minH: 22, maxH: 140, flat: 0.93, minD: 200, maxD: 1500, spacing: 260 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf3f5f7, roughness: 0.5 });
    const blade = bladeGeometry();
    for (const [x, z, h] of sites) {
      const t = turbine(white, blade);
      t.group.position.set(x, h, z); t.group.rotation.y = 0.6;
      group.add(t.group); dyn.blades.push([t.hub, 0.5 + rnd() * 0.4]); keep.add(t.hub);
    }
  }
  // phare sur la côte
  {
    const q = {}; let best = null;
    for (let a = 0; a < 360 && !best; a += 3) for (let r = 1500; r < 2300; r += 20) {
      const x = -10 + Math.cos(a * Math.PI / 180) * r, z = -30 + Math.sin(a * Math.PI / 180) * r;
      const tmp = { h: 0, nx: 0, ny: 1, nz: 0 }; world.terrain.sample(x, z, tmp);
      world.terrain.sample(x + 40 * Math.cos(a * Math.PI / 180), z + 40 * Math.sin(a * Math.PI / 180), q);
      if (tmp.h > 6 && tmp.h < 30 && q.h < 1 && tmp.ny > 0.9) { best = [x, z, tmp.h]; break; }
    }
    if (best) {
      const [x, z, h] = best;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.4, 30, 32), new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.6 })); body.position.set(x, h + 15, z); body.castShadow = true;
      for (let k = 0; k < 3; k++) { const band = new THREE.Mesh(new THREE.CylinderGeometry(2.7 - k * 0.3, 2.9 - k * 0.3, 3.2, 32), new THREE.MeshStandardMaterial({ color: 0xc8261d, roughness: 0.6 })); band.position.set(x, h + 5 + k * 9, z); group.add(band); }
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 2.4, 24), new THREE.MeshBasicMaterial({ color: 0xffe6a0, toneMapped: false })); lamp.position.set(x, h + 31.5, z);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.4, 2.2, 24), new THREE.MeshStandardMaterial({ color: 0x222831 })); roof.position.set(x, h + 33.8, z);
      group.add(body, lamp, roof); dyn.lighthouse = lamp;
    }
  }

  for (const [x, z, r, h] of colliders) world.addCollider(x, z, r, h);
  mergeStatic(group, keep);
  scene.add(group);

  const lightCols = [0xff2a1c, 0xff2a1c, 0xff2a1c, 0xff2a1c, 0xff2a1c];
  return {
    group,
    /** n feux rouges allumés (0-5) ; go = tous au vert. */
    setStartLights(n, go = false) { dyn.startLights.forEach((m, i) => m.color.setHex(go ? 0x22ff6a : i < n ? lightCols[i] : 0x2b0a0a)); },
    update(dt, night, t) {
      for (const m of dyn.windows) m.emissiveIntensity = smoothstep(0.25, 0.8, night) * 1.4;
      for (const [hub, sp] of dyn.blades) hub.rotation.z += dt * sp;
      if (dyn.lighthouse) dyn.lighthouse.material.color.setRGB(1, 0.9, 0.62).multiplyScalar(0.3 + 2.5 * smoothstep(0.3, 0.8, night) * (0.6 + 0.4 * Math.sin(t * 2.2)));
    },
  };
}

/** Fusionne les maillages statiques d'un groupe par matériau (et mode d'ombre) : quelques appels de dessin au lieu de centaines.
 *  Les objets animés (keep) et les maillages instanciés restent tels quels ; les matériaux sont conservés (leurs couleurs restent animables). */
function mergeStatic(group, keep) {
  group.updateMatrixWorld(true);
  const buckets = new Map(), victims = [];
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return;
    for (let p = o; p; p = p.parent) if (keep.has(p)) return;
    const g = o.geometry;
    if (!g.index || !g.attributes.normal) return;
    const sig = Object.keys(g.attributes).sort().join(',');
    const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}|${sig}`;
    if (!buckets.has(key)) buckets.set(key, { mat: o.material, cast: o.castShadow, recv: o.receiveShadow, geos: [], renderOrder: o.renderOrder });
    buckets.get(key).geos.push(g.clone().applyMatrix4(o.matrixWorld));
    victims.push(o);
  });
  for (const o of victims) { o.removeFromParent(); }
  for (const b of buckets.values()) {
    const merged = b.geos.length > 1 ? mergeGeometries(b.geos, false) : b.geos[0];
    if (!merged) continue;
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.renderOrder; m.matrixAutoUpdate = false;
    group.add(m);
  }
  // groupes vidés : retirés de l'arbre (parcours plus court à chaque image)
  const empty = []; group.traverse((o) => { if (o !== group && !o.isMesh && o.children.length === 0 && !keep.has(o)) empty.push(o); });
  for (const o of empty) o.removeFromParent();
}
