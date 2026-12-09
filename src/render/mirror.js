// Rétroviseurs : une petite vue vers l'arrière, redessinée une image sur deux, affichée
//   - dans les vraies glaces de l'habitacle quand le modèle en a (vue intérieure) ;
//   - sinon dans un bandeau en haut de l'écran.
import * as THREE from 'three';

const W = 448, H = 136, ASPECT = W / H;
// contours des glaces relevés sur une capture 1280×720 de la vue intérieure (champ vertical 70°), puis reportés
// dans le repère de la voiture à la profondeur `depth` (m devant les yeux, juste devant la glace d'origine).
// `u` : portion de la vue arrière montrée (0 = gauche, 1 = droite, dans le sens du miroir).
const z = (ox, oy, k, pts) => pts.map(([x, y]) => [ox + x / k, oy + y / k]);
const GLASS = {
  ferrari: [
    { depth: 0.483, u: [0, 1], pts: z(840, 240, 4, [[110, 185], [130, 155], [180, 140], [400, 118], [700, 100], [900, 88], [1100, 85], [1150, 100], [1160, 130], [1155, 215], [1125, 250], [1050, 285], [850, 315], [600, 332], [300, 328], [200, 315], [140, 290], [112, 240]]) },
    { depth: 0.59, u: [0, 0.46], pts: z(0, 450, 4, [[30, 320], [90, 270], [200, 215], [370, 160], [520, 120], [670, 93], [730, 100], [775, 140], [805, 220], [815, 300], [805, 360], [770, 400], [670, 425], [520, 440], [320, 460], [200, 468], [120, 455], [65, 420]]) },
  ],
  aventador: [
    { depth: 0.655, u: [0, 1], pts: z(800, 260, 5, [[95, 255], [155, 177], [500, 168], [870, 160], [893, 198], [865, 260], [795, 288], [500, 305], [170, 318]]) },
    { depth: 0.75, u: [0, 0.46], pts: z(100, 370, 5, [[173, 290], [275, 155], [620, 132], [950, 107], [1085, 255], [910, 425], [620, 428], [275, 415]]) },
  ],
};

export class Mirrors {
  constructor(renderer, scene, trees, fx) {
    this.renderer = renderer; this.scene = scene; this.trees = trees; this.fx = fx;
    this.rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 0 });
    this.cam = new THREE.PerspectiveCamera(20.5, ASPECT, 0.4, 220);
    this.mat = new THREE.MeshBasicMaterial({ map: this.rt.texture, fog: false, side: THREE.DoubleSide, color: 0xd8dee6 });
    // bandeau : cadre sombre + image retournée
    this.hud = new THREE.Scene(); this.hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
    const frame = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x07090c, toneMapped: false, depthTest: false }));
    const view = new THREE.PlaneGeometry(1, 1), uv = view.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    const img = new THREE.Mesh(view, this.mat.clone()); img.material.depthTest = false; img.renderOrder = 1;
    this.frame = frame; this.img = img; this.hud.add(frame, img);
    this.cars = new Map(); this.glass = null; this.tick = 0; this._p = new THREE.Vector3(); this._t = new THREE.Vector3();
  }

  /** Glaces posées dans l'habitacle du joueur (créées une fois par voiture). */
  _glassFor(player) {
    const visual = player.visual;
    if (this.cars.has(visual)) return this.cars.get(visual);
    const defs = GLASS[player.spec.model || 'ferrari'];
    let group = null;
    if (defs) {
      group = new THREE.Group();
      const eye = new THREE.Vector3(...player.spec.cam.cockpit);
      const fwd = new THREE.Vector3(0, -0.035, 0.9994), up = new THREE.Vector3(-0.0448, 0.9984, 0.0349), right = new THREE.Vector3().crossVectors(fwd, up).normalize();   // tête légèrement penchée
      const ty = Math.tan(35 * Math.PI / 180), tx = ty * 16 / 9;
      for (const d of defs) {
        const xs = d.pts.map((p) => p[0]), ys = d.pts.map((p) => p[1]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const shape = d.pts.map(([x, y]) => new THREE.Vector2(x, y));
        const tris = THREE.ShapeUtils.triangulateShape(shape, []);
        const pos = [], uv = [];
        const vSpan = Math.min(1, ASPECT * (d.u[1] - d.u[0]) / ((x1 - x0) / (y1 - y0)));
        for (const [x, y] of d.pts) {
          const nx = x / 640 - 1, ny = 1 - y / 360;
          const p = fwd.clone().addScaledVector(right, nx * tx).addScaledVector(up, ny * ty).multiplyScalar(d.depth).add(eye);
          pos.push(p.x, p.y, p.z);
          const s = d.u[0] + (x - x0) / (x1 - x0) * (d.u[1] - d.u[0]);
          uv.push(1 - s, 0.5 + ((y1 + y0) / 2 - y) / (y1 - y0) * vSpan);   // image inversée comme dans un miroir
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(tris.flat());
        const m = new THREE.Mesh(g, this.mat); m.renderOrder = 3; group.add(m);
      }
      group.visible = false;
      visual.root.add(group); visual.mirrorGlass = group;
    }
    this.cars.clear(); this.cars.set(visual, group);
    return group;
  }

  /** Shaders de la vue arrière : à compiler d'avance, sinon la première apparition fige une image. */
  compile() {
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.rt);
    this.renderer.compile(this.scene, this.cam);
    this.renderer.setRenderTarget(prev);
  }

  /** Avant le rendu principal : décide quoi montrer et redessine la vue arrière. Renvoie true s'il faut le bandeau. */
  update(game, enabled) {
    const p = game.player;
    const live = enabled && p && !game.photo && !game.intro && (game.state === 'racing' || game.state === 'countdown' || game.state === 'paused');
    const interior = live && game.cameraRig.mode === 1;
    const glass = p ? this._glassFor(p) : null;
    if (glass) glass.visible = !!interior;
    const strip = live && (interior ? !glass : game.mode !== 'free' && game.cameraRig.mode !== 4);
    if (!live || (!strip && !(interior && glass))) return false;
    // en vue intérieure le rendu principal est déjà lourd : le miroir n'est rafraîchi qu'une image sur trois
    this.tick = (this.tick + 1) % (interior ? 3 : 2);
    if (this.tick === 0 && game.state !== 'paused') this._render(p, glass, game.racers);
    return strip;
  }

  _render(player, glass, racers = []) {
    const root = player.visual.root, r = this.renderer, near = this.trees.near;
    root.updateMatrixWorld();
    this.cam.position.copy(root.localToWorld(this._p.set(0, 0.72, -2.55)));
    this.cam.lookAt(root.localToWorld(this._t.set(0, 0.3, -24)));
    this.cam.updateMatrixWorld();
    // dans le miroir : les arbres lointains en images (les arbres 3D ne sont placés que devant la caméra principale)
    const uNear = near.u.uNear.value, shadows = r.shadowMap.autoUpdate, prev = r.getRenderTarget();
    near.u.uNear.value = -100;
    const hidden = [];
    for (const meshes of Object.values(near.species)) for (const m of meshes) if (m.visible) { m.visible = false; hidden.push(m); }
    if (glass) glass.visible = false;
    // fumée et étincelles : tailles en pixels d'écran, la nôtre noierait le miroir (caméra au ras du pare-chocs)
    for (const pool of [this.fx.smoke, this.fx.spark, this.fx.trail]) if (pool.mesh.visible) { pool.mesh.visible = false; hidden.push(pool.mesh); }
    // adversaires en version légère (l'image fait 136 px de haut)
    const lods = [];
    for (const car of racers) if (car !== player) { lods.push([car.visual, car.visual.activeLod ?? 0]); car.visual.setLod(2); }
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.shadowMap.autoUpdate = shadows;
    for (const [visual, lod] of lods) visual.setLod(lod);
    if (glass) glass.visible = true;
    for (const m of hidden) m.visible = true;
    near.u.uNear.value = uNear;
  }

  /** Après le rendu principal : le bandeau en haut au centre. */
  drawStrip() {
    const r = this.renderer;
    const w = Math.min(0.34, 0.2 + 200 / innerWidth), h = w * innerWidth / ASPECT / innerHeight, top = 0.985;
    this.frame.scale.set(w + 6 / innerWidth, h + 6 / innerHeight, 1); this.frame.position.set(0.5, top - h / 2, 0);
    this.img.scale.set(w, h, 1); this.img.position.set(0.5, top - h / 2, 0);
    const auto = r.autoClear; r.autoClear = false;
    r.render(this.hud, this.hudCam);
    r.autoClear = auto;
  }
}
