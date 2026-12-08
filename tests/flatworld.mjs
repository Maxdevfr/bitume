export class FlatWorld {
  constructor({ slope = 0, wallZ = null, grip = 1 } = {}) { this.slope = slope; this.wallZ = wallZ; this.gripV = grip; }
  ground(x, z, o) {
    o.h = this.slope * z; // pente le long de +Z
    const l = Math.hypot(this.slope, 1);
    o.nx = 0; o.ny = 1 / l; o.nz = -this.slope / l;
    o.grip = this.gripV; o.rr = 0; o.surf = 0;
  }
  queryStatic(cx, cy, cz, r, out) {
    if (this.wallZ !== null) {
      const d = cz + r - this.wallZ;
      if (d > 0) { out[0] = 0; out[1] = 0; out[2] = -1; out[3] = d; return 1; }
    }
    return 0;
  }
}

