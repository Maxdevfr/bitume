// Boucle de simulation à pas fixe : met à jour toutes les voitures + collisions.
import { CollisionSolver } from './collide.js';

export class Sim {
  constructor(world, hz = 240) {
    this.world = world;
    this.vehicles = [];
    this.solver = new CollisionSolver();
    this.dt = 1 / hz;
    this.acc = 0;
    this.time = 0;
    this.maxSteps = 12;
    this.onStep = null;   // callback(dt) appelé à chaque pas (IA, course…)
  }
  add(v) { this.vehicles.push(v); return v; }
  remove(v) { const i = this.vehicles.indexOf(v); if (i >= 0) this.vehicles.splice(i, 1); }

  /** Un pas de simulation de durée this.dt. */
  step() {
    const dt = this.dt, V = this.vehicles;
    for (let i = 0; i < V.length; i++) { V[i].savePrev(); }
    if (this.onStep) this.onStep(dt);
    for (let i = 0; i < V.length; i++) if (V[i].kinematic) V[i].drive(dt); else if (!V[i].ghost) V[i].update(dt);
    this.solver.solve(V, this.world, dt);
    for (let i = 0; i < V.length; i++) if (!V[i].ghost && !V[i].kinematic) V[i].integrate(dt);
    this.time += dt;
  }

  /** Avance de `frameDt` secondes réelles ; renvoie le facteur d'interpolation (0..1) pour le rendu. */
  advance(frameDt) {
    this.acc += Math.min(frameDt, 0.1);
    let n = 0;
    while (this.acc >= this.dt && n < this.maxSteps) { this.step(); this.acc -= this.dt; n++; }
    if (n === this.maxSteps) this.acc = 0;
    return this.acc / this.dt;
  }
}
