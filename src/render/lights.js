// Éclairage de nuit : phares réels de la voiture du joueur, lampadaires le long du circuit (poteaux, têtes lumineuses,
// halos et nappes de lumière sur la chaussée). Tout s'éteint de jour.
import * as THREE from 'three';
import { smoothstep } from '../util.js';

function glowTexture(size = 128, stops = [[0, 'rgba(255,230,170,1)'], [0.25, 'rgba(255,200,120,0.55)'], [1, 'rgba(255,180,90,0)']]) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class NightLights {
  constructor(scene, world, atmosphere) {
    this.scene = scene; this.world = world; this.atm = atmosphere;
    this.spots = []; this.on = false; this.owner = null;
    this.beamI = 700;   // intensité des phares (candela) : au-delà, la chaussée devant le capot sature en aplat blanc
    this._buildLamps();
  }

  /** Phares : 2 projecteurs accrochés à la voiture (repère : Z avant, Y haut). */
  attach(visual) {
    this.detach();
    this.owner = visual;
    for (const sx of [0.62, -0.62]) {
      const s = new THREE.SpotLight(0xfff0d8, 0, 150, 0.46, 1.0, 1.5);
      s.position.set(sx, -0.1, 2.1); s.target.position.set(sx * 0.55, -1.6, 40);
      s.castShadow = false; s.visible = false;
      visual.root.add(s); visual.root.add(s.target);
      this.spots.push(s);
    }
    this.on = false;
  }
  detach() { for (const s of this.spots) { s.removeFromParent(); s.target.removeFromParent(); s.dispose && s.dispose(); } this.spots = []; this.owner = null; }

  _buildLamps() {
    const tr = this.world.track, N = tr.n;
    const poles = [];
    const step = Math.round(62 / tr.ds);
    for (let i = 0, k = 0; i < N; i += step, k++) {
      const side = k % 2 ? -1 : 1;
      const hw = tr.halfW[i];
      const wall = side > 0 ? tr.wallL[i] : tr.wallR[i];
      const u = side * (wall < 1e8 ? wall + 3.2 : hw + 12.5);
      const x = tr.x[i] + tr.tz[i] * u, z = tr.z[i] - tr.tx[i] * u;
      this.world.ground(x, z, this._g || (this._g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 }));
      const y = this._g.h;
      // point sur la chaussée sous le lampadaire
      const uRoad = side * (hw * 0.45);
      const rx = tr.x[i] + tr.tz[i] * uRoad, rz = tr.z[i] - tr.tx[i] * uRoad;
      poles.push({ x, y, z, side, ang: Math.atan2(tr.tx[i], tr.tz[i]), rx, rz, ry: tr.y[i] + Math.tan(tr.bank[i]) * uRoad, inward: Math.atan2(rx - x, rz - z) });
      this.world.addCollider(x, z, 0.28, 9);
    }
    this.poles = poles;
    const n = poles.length;
    // poteau + bras : un seul maillage instancié
    const pole = new THREE.CylinderGeometry(0.1, 0.17, 9.2, 8); pole.translate(0, 4.6, 0);
    const arm = new THREE.BoxGeometry(0.1, 0.1, 3.0); arm.translate(0, 9.15, 1.5);
    const head = new THREE.BoxGeometry(0.55, 0.14, 1.0); head.translate(0, 9.05, 2.9);
    this.poleMesh = new THREE.InstancedMesh(mergeSimple([pole, arm]), new THREE.MeshStandardMaterial({ color: 0x4b5058, metalness: 0.7, roughness: 0.45 }), n);
    this.headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.9, 0.7), toneMapped: false });
    this.headMesh = new THREE.InstancedMesh(head, this.headMat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    poles.forEach((o, i) => {
      q.setFromAxisAngle(up, o.inward); p.set(o.x, o.y, o.z);   // le bras s'incline vers la piste
      m.compose(p, q, s); this.poleMesh.setMatrixAt(i, m); this.headMesh.setMatrixAt(i, m);
    });
    this.poleMesh.castShadow = true; this.poleMesh.frustumCulled = false; this.headMesh.frustumCulled = false;
    this.scene.add(this.poleMesh, this.headMesh);
    // nappes de lumière au sol (additives)
    const poolTex = glowTexture(128, [[0, 'rgba(255,225,170,0.9)'], [0.45, 'rgba(255,200,130,0.32)'], [1, 'rgba(255,190,110,0)']]);
    const pg = new THREE.PlaneGeometry(21, 21); pg.rotateX(-Math.PI / 2);
    this.poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false, toneMapped: false });
    this.poolMesh = new THREE.InstancedMesh(pg, this.poolMat, n); this.poolMesh.frustumCulled = false; this.poolMesh.renderOrder = 1;
    poles.forEach((o, i) => { m.compose(p.set(o.rx, o.ry + 0.05, o.rz), new THREE.Quaternion(), s); this.poolMesh.setMatrixAt(i, m); });
    this.scene.add(this.poolMesh);
    // halos des têtes de lampadaires (visibles de loin)
    const pos = new Float32Array(n * 3);
    poles.forEach((o, i) => { const hx = o.x + Math.sin(o.inward) * 2.9, hz = o.z + Math.cos(o.inward) * 2.9; pos.set([hx, o.y + 8.9, hz], i * 3); });
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.glowMat = new THREE.PointsMaterial({ map: glowTexture(64), size: 6.5, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    this.glow = new THREE.Points(gg, this.glowMat); this.glow.frustumCulled = false; this.glow.renderOrder = 5;
    this.scene.add(this.glow);
  }

  /** manual : phares forcés ; renvoie true si les phares sont allumés. */
  update(dt, night, manual) {
    const lamp = smoothstep(0.12, 0.7, night);
    this.poolMat.opacity = 0.6 * lamp; this.glowMat.opacity = lamp;
    this.headMat.color.setRGB(0.18 + 2.6 * lamp, 0.16 + 2.2 * lamp, 0.12 + 1.5 * lamp);
    this.poolMesh.visible = this.glow.visible = lamp > 0.01;
    const want = night > 0.3 || manual;
    if (want !== this.on) { this.on = want; for (const s of this.spots) s.visible = want; }
    const k = this.on ? 1 : 0;
    for (const s of this.spots) s.intensity += (k * this.beamI - s.intensity) * Math.min(1, dt * 10);
    return this.on;
  }
}

function mergeSimple(geos) {
  // fusion minimale de géométries indexées (position + normale) sans dépendance supplémentaire
  let vc = 0, ic = 0; for (const g of geos) { vc += g.attributes.position.count; ic += g.index.count; }
  const pos = new Float32Array(vc * 3), nor = new Float32Array(vc * 3), idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vo * 3); nor.set(g.attributes.normal.array, vo * 3);
    for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + vo;
    vo += g.attributes.position.count; io += g.index.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); m.setIndex(new THREE.BufferAttribute(idx, 1));
  return m;
}
