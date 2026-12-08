// Effets : traces de gomme, fumée de pneus, poussière, étincelles, flammes d'échappement, pluie.
import * as THREE from 'three';
import { clamp, mulberry32 } from '../util.js';
import { SURF } from '../sim/vehicle.js';

const MAX_P = 1600, MAX_A = 500, MAX_SKID = 7000;

function pointsMaterial(additive) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false,
    uniforms: { uScale: { value: 600 } },
    vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aCol; varying float vA; varying vec3 vC; uniform float uScale;
void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.5), 0.0, 220.0); vA = aAlpha; vC = aCol; }`,
    fragmentShader: `varying float vA; varying vec3 vC;
void main(){ vec2 p = gl_PointCoord - 0.5; float d = length(p); float a = smoothstep(0.5, 0.05, d) * vA; if (a < 0.003) discard; gl_FragColor = vec4(vC, a); }`,
  });
}

class Pool {
  constructor(n, additive, scene) {
    this.n = n; this.count = 0;
    this.pos = new Float32Array(n * 3); this.size = new Float32Array(n); this.alpha = new Float32Array(n); this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.maxLife = new Float32Array(n); this.s0 = new Float32Array(n); this.s1 = new Float32Array(n); this.a0 = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = pointsMaterial(additive);
    this.mesh = new THREE.Points(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.head = 0;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, a0, r, g, b, grav = 0, drag = 1) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0; this.grav[i] = grav; this.drag[i] = drag;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
  }
  update(dt) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; this.size[i] = 0; continue; }
      this.life[i] -= dt;
      const k = 1 - this.life[i] / this.maxLife[i];
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      this.alpha[i] = this.a0[i] * (1 - k) * (k < 0.08 ? k / 0.08 : 1);
    }
    for (const a of ['position', 'aSize', 'aAlpha', 'aCol']) this.geo.attributes[a].needsUpdate = true;
  }
}

const GLARE_MAX = 64;
/** Halos lumineux (feux arrière, stops, phares) : un seul Points additif pour toutes les voitures, rempli à chaque image
 *  (aucun passage de post-traitement : visible aussi au préréglage Bas). */
class Glare {
  constructor(scene) {
    this.n = GLARE_MAX; this.count = 0;
    this.pos = new Float32Array(this.n * 3); this.size = new Float32Array(this.n); this.alpha = new Float32Array(this.n); this.col = new Float32Array(this.n * 3);
    const g = this.geo = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = pointsMaterial(true);
    this.mesh = new THREE.Points(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  begin() { this.count = 0; }
  add(x, y, z, size, alpha, r, g, b) {
    if (this.count >= this.n) return; const i = this.count++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.size[i] = size; this.alpha[i] = alpha; this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
  }
  end(scale) {
    this.geo.setDrawRange(0, this.count); this.mesh.visible = this.count > 0; this.mat.uniforms.uScale.value = scale;
    if (this.count) for (const a of ['position', 'aSize', 'aAlpha', 'aCol']) this.geo.attributes[a].needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, world, Q) {
    this.scene = scene; this.world = world; this.Q = Q;
    this.smoke = new Pool(MAX_P, false, scene);
    this.spark = new Pool(MAX_A, true, scene);
    this.glare = new Glare(scene); this.trail = new Pool(1500, true, scene); this.trail.mesh.visible = false; this.trailLast = new Map();
    this.rnd = mulberry32(11);
    this.last = new Map();   // dernier point de trace par roue
    // traces de gomme : un seul maillage en tampon circulaire
    this.skidPos = new Float32Array(MAX_SKID * 4 * 3); this.skidCol = new Float32Array(MAX_SKID * 4 * 4);
    const idx = new Uint32Array(MAX_SKID * 6);
    for (let i = 0; i < MAX_SKID; i++) { const v = i * 4; idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.skidCol, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
    this.skidMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, fog: true }));
    this.skidMesh.frustumCulled = false; this.skidMesh.renderOrder = 1;
    scene.add(this.skidMesh);
    this.skidHead = 0; this.skidGeo = g;
    this._makeRain();
    this.setQuality(Q);
    this.t = 0;
  }
  setQuality(Q) { this.Q = Q; this.pf = Q.particles; }

  _makeRain() {
    const n = 2600, seeds = new Float32Array(n * 2 * 3), ends = new Float32Array(n * 2);
    const r = mulberry32(21);
    for (let i = 0; i < n; i++) { const a = r(), b = r(), c = r(); for (let k = 0; k < 2; k++) { seeds.set([a, b, c], (i * 2 + k) * 3); ends[i * 2 + k] = k; } }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.rainU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmount: { value: 0 }, uVel: { value: new THREE.Vector3() }, uLight: { value: 1 } };
    this.rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.rainU, fog: false,
      vertexShader: `attribute vec3 aSeed; attribute float aEnd; uniform float uTime, uAmount; uniform vec3 uCam, uVel; varying float vA;
void main(){
  vec3 box = vec3(46.0, 30.0, 46.0);
  vec3 p = aSeed;
  p.y = fract(aSeed.y - uTime * (0.55 + aSeed.x * 0.15));
  vec3 w = (fract((p * box + uCam - uVel * 0.0) / box + vec3(0.0)) ) ;
  vec3 world = uCam + (vec3(aSeed.x, p.y, aSeed.z) - 0.5) * box;
  // retombe dans le cube centré sur la caméra
  world.x = uCam.x + mod(aSeed.x * box.x - uCam.x, box.x) - box.x * 0.5;
  world.z = uCam.z + mod(aSeed.z * box.z - uCam.z, box.z) - box.z * 0.5;
  world.y = uCam.y + (p.y - 0.5) * box.y;
  float len = 0.55 + length(uVel) * 0.012;
  world += (aEnd > 0.5 ? vec3(0.0, len, 0.0) - uVel * 0.012 : vec3(0.0));
  vec4 mv = viewMatrix * vec4(world, 1.0); gl_Position = projectionMatrix * mv;
  vA = (1.0 - aEnd * 0.6) * step(aSeed.z, uAmount);
}`,
      fragmentShader: `varying float vA; uniform float uLight; void main(){ gl_FragColor = vec4(vec3(0.75, 0.82, 0.95) * uLight, 0.32 * vA); }`,
    }));
    this.rain.frustumCulled = false; this.rain.renderOrder = 4; this.rain.visible = false;
    this.scene.add(this.rain);
  }

  _skid(key, x, y, z, nx, nz, width, alpha, dark) {
    const L = this.last.get(key);
    const px = x, pz = z;
    if (alpha < 0.05) { this.last.delete(key); return; }
    if (L && Math.hypot(px - L.x, pz - L.z) < 0.35 && this.t - L.t < 0.25) return;
    if (L && this.t - L.t < 0.12 && Math.hypot(px - L.x, pz - L.z) < 6) {
      const i = this.skidHead; this.skidHead = (this.skidHead + 1) % MAX_SKID;
      const P = this.skidPos, C = this.skidCol, o = i * 12, c = i * 16;
      const hw = width / 2;
      P[o] = L.x + L.nx * hw; P[o + 1] = L.y + 0.015; P[o + 2] = L.z + L.nz * hw;
      P[o + 3] = L.x - L.nx * hw; P[o + 4] = L.y + 0.015; P[o + 5] = L.z - L.nz * hw;
      P[o + 6] = x + nx * hw; P[o + 7] = y + 0.015; P[o + 8] = z + nz * hw;
      P[o + 9] = x - nx * hw; P[o + 10] = y + 0.015; P[o + 11] = z - nz * hw;
      const a0 = L.a, a1 = alpha;
      const cr = dark[0], cg = dark[1], cb = dark[2];
      C.set([cr, cg, cb, a0, cr, cg, cb, a0, cr, cg, cb, a1, cr, cg, cb, a1], c);
      this.skidGeo.attributes.position.needsUpdate = true; this.skidGeo.attributes.color.needsUpdate = true;
    }
    this.last.set(key, { x, y, z, nx, nz, a: alpha, t: this.t });
  }

  /** Mise à jour par image. game : Game (racers, camera, atmosphere…) */
  update(dt, game, alpha) {
    this.t += dt;
    const pf = this.pf, rnd = this.rnd;
    const wet = game.atmosphere.weather.wet;
    const camPos = game.camera.position;
    for (const r of game.racers) {
      const v = r.veh;
      if (r.visual && r.visual.root.visible === false) continue;
      const dcam = Math.hypot(v.px - camPos.x, v.pz - camPos.z);
      if (dcam > 260) continue;
      for (let i = 0; i < 4; i++) {
        const w = v.wheels[i];
        const key = r.veh.spec.id + (r.isPlayer ? 'P' : r.name) + i;
        if (!w.contact || w.skid < 0.05) { this.last.delete(key); if (w.contact && w.surf >= SURF.GRASS && v.speed > 4 && rnd() < dt * 40 * pf) this._dust(w, v); continue; }
        const onRoad = w.surf === SURF.ASPHALT || w.surf === SURF.KERB;
        if (onRoad) {
          const l = Math.hypot(w.lx_, w.lz_) || 1;
          const dark = [0.015, 0.015, 0.017];
          this._skid(key, w.cx, w.cy, w.cz, w.lx_ / l, w.lz_ / l, 0.26, clamp(w.skid * 0.75, 0, 0.7) * (1 - 0.45 * wet), dark);
          if (rnd() < dt * 90 * w.skid * pf) this._tireSmoke(w, v, wet);
        } else if (rnd() < dt * 70 * pf) this._dust(w, v);
      }
      // étincelles : contact châssis / murs
      if (r.isPlayer || dcam < 120) {
        if (v.lastImpact > 2) this._sparks(v, clamp(v.lastImpact * 4, 4, 40));
      }
      // flammes d'échappement (limiteur / lever de pied à haut régime)
      if (r.isPlayer && v.fuelCut && v.rpm > v.spec.engine.redline * 0.9 && v.input.throttle > 0.7 && rnd() < dt * 18) this._flame(v);
    }
    this.smoke.update(dt); this.spark.update(dt);
    this._carLights(dt, game);
    // échelle des sprites
    const h = game.renderer.domElement.height / game.renderer.getPixelRatio();
    const scale = (h * game.renderer.getPixelRatio()) / (2 * Math.tan(game.camera.fov * Math.PI / 360));
    this.smoke.mat.uniforms.uScale.value = scale; this.spark.mat.uniforms.uScale.value = scale; this.trail.mat.uniforms.uScale.value = scale; this._scale = scale;
    // pluie
    const rain = game.atmosphere.weather.rain;
    this.rain.visible = rain > 0.02;
    if (this.rain.visible) {
      this.rainU.uTime.value += dt; this.rainU.uCam.value.copy(camPos);
      this.rainU.uAmount.value = rain; this.rainU.uVel.value.set(game.player.veh.vx, game.player.veh.vy, game.player.veh.vz);
      this.rainU.uLight.value = 0.35 + 0.65 * game.atmosphere.day;
    }
  }

  /** Halos des feux (arrière rouges, plus forts au freinage ; avant blancs-chauds) et traînées lumineuses la nuit. */
  _carLights(dt, game) {
    const gl = this.glare, cam = game.camera.position, night = game.atmosphere.night;
    const inCockpit = game.cameraRig && game.cameraRig.mode === 1;
    gl.begin();
    let trailOn = false; const tmp = [0, 0, 0];
    for (const r of game.racers) {
      const vis = r.visual; if (!vis || vis.root.visible === false) continue;
      const v = r.veh, dx = cam.x - v.px, dz = cam.z - v.pz, d = Math.hypot(dx, dz);
      if (d > 320 || (r.isPlayer && inCockpit)) continue;
      const sp = v.spec, d0 = sp.dims, over = Math.max(0.2, (d0.len - sp.wheelbase) * 0.5);
      const fx = v.r02, fz = v.r22, fl = Math.hypot(fx, fz) || 1;   // avant de la voiture dans le plan horizontal
      const toCam = (dx * fx + dz * fz) / (fl * (d || 1));          // > 0 : la caméra est devant la voiture
      const on = vis.lightsOn, brake = vis.brake || 0;
      const near = clamp(d / 14, 0.2, 1), sz = (0.45 + d * 0.0045) * near;   // de près, des halos énormes masqueraient la carrosserie
      const yL = d0.hgt * 0.62 - sp.cgHeight, hw = d0.wid * 0.36;
      // arrière : visible si la caméra est derrière
      const a = clamp(-toCam * 2.2 + 0.1, 0, 1) * ((on ? 0.45 : 0) + brake * (on ? 0.5 : 0.35) * (0.4 + 0.6 * clamp(night + 0.2, 0, 1)));
      if (a > 0.02) for (const sx of [-hw, hw]) {
        v.toWorld(sx, yL, -(v.b + over * 0.8) - 0.05, tmp);
        gl.add(v.px + tmp[0], v.py + tmp[1], v.pz + tmp[2], sz * (1 + 0.9 * brake), a, 1.0, 0.09, 0.05);
      }
      // avant : phares allumés, visibles si la caméra est devant
      const ah = on ? clamp(toCam * 2.2 + 0.1, 0, 1) * 0.6 : 0;
      if (ah > 0.02) for (const sx of [-hw * 0.85, hw * 0.85]) {
        v.toWorld(sx, yL - 0.08, v.a + over * 0.7 + 0.05, tmp);
        gl.add(v.px + tmp[0], v.py + tmp[1], v.pz + tmp[2], sz * 1.3, ah * near, 1.0, 0.9, 0.72);
      }
      // traînées lumineuses : nuit, vitesse élevée, voitures proches
      if (night > 0.35 && v.speed > 28 && d < 140 && (r.isPlayer || d < 45)) {
        trailOn = true; const key = r.isPlayer ? 'P' : r.name;
        for (const sx of [-hw, hw]) {
          v.toWorld(sx, yL, -(v.b + over * 0.9), tmp);
          const x = v.px + tmp[0], y = v.py + tmp[1], z = v.pz + tmp[2], k = key + (sx > 0 ? 'r' : 'l'), last = this.trailLast.get(k);
          const steps = last ? clamp(Math.ceil(Math.hypot(x - last[0], z - last[2]) / 0.22), 1, 16) : 1;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps, px = last ? last[0] + (x - last[0]) * t : x, py = last ? last[1] + (y - last[1]) * t : y, pz = last ? last[2] + (z - last[2]) * t : z;
            this.trail.emit(px, py, pz, 0, 0, 0, 0.5, 0.26, 0.07, 0.20 * clamp((night - 0.35) * 2, 0, 1) * (0.5 + 0.5 * brake), 1.0, 0.08, 0.04, 0, 0);
          }
          this.trailLast.set(k, [x, y, z]);
        }
      } else if (this.trailLast.size) { const key = r.isPlayer ? 'P' : r.name; this.trailLast.delete(key + 'l'); this.trailLast.delete(key + 'r'); }
    }
    gl.end(this._scale || 800);
    if (trailOn || this.trail.mesh.visible) { this.trail.update(dt); this.trail.mesh.visible = trailOn || this._trailHold > 0; this._trailHold = trailOn ? 0.7 : (this._trailHold || 0) - dt; }
  }

  _tireSmoke(w, v, wet) {
    const g = 0.78 + this.rnd() * 0.15;
    this.smoke.emit(w.cx + (this.rnd() - 0.5) * 0.2, w.cy + 0.1, w.cz + (this.rnd() - 0.5) * 0.2, v.vx * 0.25 + (this.rnd() - 0.5) * 0.8, 0.5 + this.rnd() * 0.9, v.vz * 0.25 + (this.rnd() - 0.5) * 0.8, 1.4 + this.rnd() * 0.9, 0.5, 2.8 + this.rnd() * 1.5, 0.34 * (1 - 0.5 * wet), g, g, g * 1.02, -0.4, 1.6);
  }
  _dust(w, v) {
    const s = w.surf;
    const col = s === SURF.SAND ? [0.82, 0.72, 0.52] : s === SURF.GRAVEL ? [0.62, 0.58, 0.52] : s === SURF.DIRT ? [0.55, 0.45, 0.34] : [0.42, 0.5, 0.3];
    const sp = clamp(v.speed / 30, 0.2, 1);
    this.smoke.emit(w.cx, w.cy + 0.1, w.cz, v.vx * 0.2 + (this.rnd() - 0.5) * 1.2, 0.7 + this.rnd() * 1.3, v.vz * 0.2 + (this.rnd() - 0.5) * 1.2, 1.0 + this.rnd() * 1.1, 0.4, 2.2 + this.rnd(), 0.30 * sp, col[0], col[1], col[2], -0.3, 1.8);
  }
  _sparks(v, n) {
    const tmp = [0, 0, 0];
    for (let k = 0; k < n * this.pf; k++) {
      const imp = v.impacts && v.impacts.length ? v.impacts[(k % v.impacts.length)] : null;
      const lx = imp ? imp.x : (this.rnd() - 0.5) * 1.8, ly = imp ? imp.y : -0.3, lz = imp ? imp.z : (this.rnd() - 0.5) * 3;
      v.toWorld(lx, ly, lz, tmp);
      this.spark.emit(v.px + tmp[0], v.py + tmp[1], v.pz + tmp[2], v.vx * 0.4 + (this.rnd() - 0.5) * 7, 1 + this.rnd() * 5, v.vz * 0.4 + (this.rnd() - 0.5) * 7, 0.35 + this.rnd() * 0.5, 0.09, 0.03, 1, 1.0, 0.65 + this.rnd() * 0.25, 0.25, 9.8, 0.4);
    }
    v.impacts = [];
  }
  _flame(v) {
    const tmp = [0, 0, 0];
    for (const sx of [-0.55, 0.55]) {
      v.toWorld(sx, -0.12, -v.b - 1.0, tmp);
      this.spark.emit(v.px + tmp[0], v.py + tmp[1], v.pz + tmp[2], v.vx * 0.9 - v.r02 * 4, 0.3, v.vz * 0.9 - v.r22 * 4, 0.12 + this.rnd() * 0.08, 0.35, 0.1, 1.0, 1.0, 0.55, 0.12, 0, 6);
    }
  }
}
