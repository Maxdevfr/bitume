// Collisions : points du châssis ↔ sol, sphères ↔ obstacles statiques, sphères ↔ autres voitures.
// Solveur à impulsions séquentielles (Gauss-Seidel) avec friction de Coulomb et restitution.
//
// Interface attendue du monde (voir world.js) :
//   world.ground(x, z, out)                       → out.h, nx, ny, nz, grip, rr, surf
//   world.queryStatic(cx, cy, cz, r, out) → n      → out[4k..4k+3] = nx, ny, nz, profondeur (normale sortante de l'obstacle)

const MAX_C = 160;

class Contact {
  constructor() { this.a = null; this.b = null; this.px = 0; this.py = 0; this.pz = 0; this.nx = 0; this.ny = 1; this.nz = 0; this.depth = 0; this.e = 0.2; this.mu = 0.4; this.kind = 0; this.reset(); }
  reset() { this.ln = 0; this.lt1 = 0; this.lt2 = 0; this.bias = 0; this.mn = 1; this.mt1 = 1; this.mt2 = 1; this.t1x = 0; this.t1y = 0; this.t1z = 0; this.t2x = 0; this.t2y = 0; this.t2z = 0; }
}

export class CollisionSolver {
  constructor() {
    this.pool = []; for (let i = 0; i < MAX_C; i++) this.pool.push(new Contact());
    this.n = 0;
    this.out = new Float64Array(64);
    this.wpt = [0, 0, 0];
    this.events = []; // {veh, speed, x,y,z}
    this.iterations = 6;
  }

  _add(a, b, px, py, pz, nx, ny, nz, depth, e, mu, kind) {
    if (this.n >= MAX_C) return null;
    const c = this.pool[this.n++];
    c.a = a; c.b = b; c.px = px; c.py = py; c.pz = pz; c.nx = nx; c.ny = ny; c.nz = nz; c.depth = depth; c.e = e; c.mu = mu; c.kind = kind;
    c.reset();
    return c;
  }

  /** Détection + résolution pour toutes les voitures. */
  solve(vehicles, world, dt) {
    this.n = 0;
    const g = this._g || (this._g = { h: 0, nx: 0, ny: 1, nz: 0, grip: 1, rr: 0, surf: 0 });
    const out = this.out, tmp = this.wpt;
    // 1) détection
    for (let vi = 0; vi < vehicles.length; vi++) {
      const v = vehicles[vi];
      if (v.ghost || v.kinematic) continue;   // kinematic : pilotée ailleurs (réseau), son sol et ses murs sont gérés là-bas
      // sol : points du châssis
      for (let k = 0; k < v.cpts.length; k++) {
        const p = v.cpts[k];
        v.toWorld(p[0], p[1], p[2], tmp);
        const x = v.px + tmp[0], y = v.py + tmp[1], z = v.pz + tmp[2];
        world.ground(x, z, g);
        const d = g.h - y;
        if (d > 0) this._add(v, null, x, y, z, g.nx, g.ny, g.nz, d, 0.12, g.surf === 2 || g.surf === 4 ? 0.8 : 0.6, 0);
      }
      // obstacles statiques : sphères
      for (let k = 0; k < v.sph.length; k++) {
        const p = v.sph[k];
        v.toWorld(p[0], p[1], p[2], tmp);
        const cx = v.px + tmp[0], cy = v.py + tmp[1], cz = v.pz + tmp[2];
        const n = world.queryStatic(cx, cy, cz, v.sphR, out);
        for (let m = 0; m < n; m++) {
          const nx = out[m * 4], ny = out[m * 4 + 1], nz = out[m * 4 + 2], depth = out[m * 4 + 3];
          // point de contact : sur la sphère, dans la direction opposée à la normale
          this._add(v, null, cx - nx * v.sphR, cy - ny * v.sphR, cz - nz * v.sphR, nx, ny, nz, depth, 0.22, 0.28, 1);
        }
      }
    }
    // voitures entre elles
    for (let i = 0; i < vehicles.length; i++) {
      const A = vehicles[i]; if (A.ghost) continue;
      for (let j = i + 1; j < vehicles.length; j++) {
        const B = vehicles[j]; if (B.ghost || (A.kinematic && B.kinematic)) continue;
        const dx = B.px - A.px, dy = B.py - A.py, dz = B.pz - A.pz;
        const rr = A.boundR + B.boundR;
        if (dx * dx + dz * dz > rr * rr || Math.abs(dy) > 3) continue;
        for (let ka = 0; ka < A.sph.length; ka++) {
          const pa = A.sph[ka];
          A.toWorld(pa[0], pa[1], pa[2], tmp);
          const ax = A.px + tmp[0], ay = A.py + tmp[1], az = A.pz + tmp[2];
          for (let kb = 0; kb < B.sph.length; kb++) {
            const pb = B.sph[kb];
            B.toWorld(pb[0], pb[1], pb[2], tmp);
            const bx = B.px + tmp[0], by = B.py + tmp[1], bz = B.pz + tmp[2];
            let nx = ax - bx, ny = ay - by, nz = az - bz;
            const d2 = nx * nx + ny * ny + nz * nz;
            const rsum = A.sphR + B.sphR;
            if (d2 >= rsum * rsum || d2 < 1e-8) continue;
            const d = Math.sqrt(d2);
            nx /= d; ny /= d; nz /= d;
            const depth = rsum - d;
            // point de contact au milieu de la zone de recouvrement
            const f = A.sphR - depth * 0.5;
            this._add(A, B, ax - nx * f, ay - ny * f, az - nz * f, nx, ny, nz, depth, 0.2, 0.3, 2);
          }
        }
      }
    }
    if (this.n === 0) return;
    // 2) pré-calculs
    for (let i = 0; i < this.n; i++) this._prepare(this.pool[i], dt);
    // 3) itérations
    for (let it = 0; it < this.iterations; it++) for (let i = 0; i < this.n; i++) this._iterate(this.pool[i]);
    // 4) événements d'impact (son, dégâts)
    for (let i = 0; i < this.n; i++) {
      const c = this.pool[i];
      if (c.kind === 0) { if (c.ln > 0) c.a.groundImpulse = (c.a.groundImpulse || 0) + c.ln; }
      if (c.ln > 0) {
        const imp = c.ln;
        const m = c.b ? Math.min(c.a.mass, c.b.mass) : c.a.mass;
        const dv = imp / m; // variation de vitesse équivalente (m/s)
        if (dv > 0.8) this._impact(c.a, c, dv);
        if (c.b && dv > 0.8) this._impact(c.b, c, dv);
      }
    }
  }

  _impact(v, c, dv) {
    // enregistre l'impact en repère local pour la déformation visuelle et le son
    const tmp = this.wpt;
    v.toLocal(c.px - v.px, c.py - v.py, c.pz - v.pz, tmp);
    v.damage += dv;
    if (dv > v.lastImpact) v.lastImpact = dv;
    if (!v.impacts) v.impacts = [];
    if (v.impacts.length < 12) v.impacts.push({ x: tmp[0], y: tmp[1], z: tmp[2], dv, kind: c.kind });
  }

  _prepare(c, dt) {
    const a = c.a, b = c.b;
    const rax = c.px - a.px, ray = c.py - a.py, raz = c.pz - a.pz;
    // masse effective normale
    let k = 1 / a.effMass(c.nx, c.ny, c.nz, rax, ray, raz);
    let rbx = 0, rby = 0, rbz = 0;
    if (b) { rbx = c.px - b.px; rby = c.py - b.py; rbz = c.pz - b.pz; k += 1 / b.effMass(c.nx, c.ny, c.nz, rbx, rby, rbz); }
    c.mn = 1 / k;
    // vitesse relative normale avant résolution
    const vn = this._relVel(c, c.nx, c.ny, c.nz);
    c.bias = 0;
    if (vn < -1.0) c.bias = -c.e * vn;
    // correction de pénétration (Baumgarte plafonné)
    const slop = 0.012;
    if (c.depth > slop) c.bias += Math.min((c.depth - slop) * 0.2 / dt, 2.5);
    // base tangentielle
    let tx, ty, tz;
    if (Math.abs(c.nx) < 0.7) { tx = 0; ty = c.nz; tz = -c.ny; } else { tx = -c.nz; ty = 0; tz = c.nx; }
    const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
    c.t1x = tx; c.t1y = ty; c.t1z = tz;
    c.t2x = c.ny * tz - c.nz * ty; c.t2y = c.nz * tx - c.nx * tz; c.t2z = c.nx * ty - c.ny * tx;
    let k1 = 1 / a.effMass(c.t1x, c.t1y, c.t1z, rax, ray, raz), k2 = 1 / a.effMass(c.t2x, c.t2y, c.t2z, rax, ray, raz);
    if (b) { k1 += 1 / b.effMass(c.t1x, c.t1y, c.t1z, rbx, rby, rbz); k2 += 1 / b.effMass(c.t2x, c.t2y, c.t2z, rbx, rby, rbz); }
    c.mt1 = 1 / k1; c.mt2 = 1 / k2;
  }

  _relVel(c, dx, dy, dz) {
    const a = c.a, b = c.b;
    let vx = a.vx + a.owy * (c.pz - a.pz) - a.owz * (c.py - a.py);
    let vy = a.vy + a.owz * (c.px - a.px) - a.owx * (c.pz - a.pz);
    let vz = a.vz + a.owx * (c.py - a.py) - a.owy * (c.px - a.px);
    if (b) {
      vx -= b.vx + b.owy * (c.pz - b.pz) - b.owz * (c.py - b.py);
      vy -= b.vy + b.owz * (c.px - b.px) - b.owx * (c.pz - b.pz);
      vz -= b.vz + b.owx * (c.py - b.py) - b.owy * (c.px - b.px);
    }
    return vx * dx + vy * dy + vz * dz;
  }

  _apply(c, jx, jy, jz) {
    c.a.applyImpulse(jx, jy, jz, c.px, c.py, c.pz);
    if (c.b) c.b.applyImpulse(-jx, -jy, -jz, c.px, c.py, c.pz);
  }

  _iterate(c) {
    // normale
    const vn = this._relVel(c, c.nx, c.ny, c.nz);
    let l = -(vn - c.bias) * c.mn;
    const old = c.ln;
    c.ln = Math.max(0, old + l);
    l = c.ln - old;
    if (l !== 0) this._apply(c, c.nx * l, c.ny * l, c.nz * l);
    // friction
    const max = c.mu * c.ln;
    const v1 = this._relVel(c, c.t1x, c.t1y, c.t1z);
    let l1 = -v1 * c.mt1;
    const o1 = c.lt1; c.lt1 = Math.max(-max, Math.min(max, o1 + l1)); l1 = c.lt1 - o1;
    if (l1 !== 0) this._apply(c, c.t1x * l1, c.t1y * l1, c.t1z * l1);
    const v2 = this._relVel(c, c.t2x, c.t2y, c.t2z);
    let l2 = -v2 * c.mt2;
    const o2 = c.lt2; c.lt2 = Math.max(-max, Math.min(max, o2 + l2)); l2 = c.lt2 - o2;
    if (l2 !== 0) this._apply(c, c.t2x * l2, c.t2y * l2, c.t2z * l2);
  }
}
