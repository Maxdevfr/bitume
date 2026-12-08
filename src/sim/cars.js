// Fiches techniques des voitures (physique). Les valeurs viennent des données constructeur,
// ajustées pour que le comportement simulé corresponde aux performances réelles
// (0-100 km/h, vitesse de pointe, freinage, adhérence latérale).
// Repère : X gauche, Y haut, Z avant ; inertia = [tangage (X), lacet (Y), roulis (Z)] en kg·m².

const base = {
  rollingRes: 0.011,
  wheelInertia: 1.7,
  steer: { maxAngle: 0.58, rate: 3.0, ackermann: 0.8, vRef: 9 },
  gearbox: { efficiency: 0.93, shiftTime: 0.09, engageTime: 0.12, minShiftGap: 0.35, upBase: 0.80, upThr: 0.17, downBase: 0.33, kickdown: 0.65, reverse: 3.2 },
};

function mk(def) {
  const d = JSON.parse(JSON.stringify(base));
  const out = { ...d, ...def };
  out.steer = { ...d.steer, ...(def.steer || {}) };
  out.gearbox = { ...d.gearbox, ...(def.gearbox || {}) };
  return out;
}

const ferrari = mk({
  id: 'f458', name: 'Ferrari 458 Italia', short: '458 Italia', maker: 'Ferrari',
  tagline: 'V8 atmosphérique 4,5 L · propulsion · 570 ch',
  model: 'ferrari',
  mass: 1560, inertia: [2300, 2400, 600], dims: { len: 4.53, wid: 1.94, hgt: 1.21 },
  cgHeight: 0.46, wheelbase: 2.65, frontWeight: 0.42, trackF: 1.68, trackR: 1.62, wheelRadius: 0.355, wheelInertia: 1.7,
  susp: { restLen: 0.25, travelUp: 0.09, travelDown: 0.10, kF: 42000, kR: 58000, cBumpF: 2700, cRebF: 4200, cBumpR: 3600, cRebR: 5800, arbF: 22000, arbR: 14000, kStop: 400000, rcF: 0.07, rcR: 0.11 },
  steer: { maxAngle: 0.58, rate: 3.0, ackermann: 0.8, vRef: 9 },
  brakes: { maxF: 2600, maxR: 1500, handbrake: 1800 },
  engine: {
    torque: [[0, 0], [1000, 285], [2000, 345], [3000, 395], [4000, 435], [5000, 490], [6000, 540], [7000, 535], [8000, 490], [9000, 445], [9600, 380]],
    idle: 1000, redline: 9000, inertia: 0.22, frictionBase: 25, frictionSlope: 0.045, idleGain: 0.6, idleMax: 120,
    clutchCap: 900, launchRpm: 5300, sound: { cyl: 8, layout: 'flat8', character: 'screamer', intake: 1.0, mech: 0.5, pops: 0.25, pipe: [0.0018, 0.22] },
  },
  gearbox: { ratios: [3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69], final: 4.44, reverse: 3.0, shiftTime: 0.12 },
  drivetrain: { type: 'RWD', diffR: { preload: 120, power: 0.25, k: 120 } },
  tireF: { mu: 1.22, fz0: 4000, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.16, muX: 1.06, muY: 0.92 },
  tireR: { mu: 1.30, fz0: 4000, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.16, muX: 1.10, muY: 0.89 },
  aero: { cdAx: 0.69, cdAy: 2.6, cdAz: 3.5, clAf: 0.30, clAr: 0.45, cpZ: -0.35 },
  paints: ['#b3141a', '#e8e8ea', '#101114', '#f1c40f', '#1f4ea6', '#2d7a4b', '#e8590c', '#7d8a96'],
  // positions de caméra (repère voiture, relatives au CG)
  cam: { hood: [0, 0.62, 0.95], cockpit: [0.36, 0.60, 0.16], bumper: [0, -0.15, 2.35], drone: [0, 4.6, -8.5] },
});

const pista = mk({
  ...ferrari, id: 'f458p', name: 'Ferrari 458 Italia — Pista', short: '458 Pista', tagline: 'Préparation circuit · allégée · slicks · appui renforcé',
  mass: 1420, inertia: [2100, 2200, 560],
  susp: { ...ferrari.susp, kF: 56000, kR: 74000, cBumpF: 3300, cRebF: 5200, cBumpR: 4400, cRebR: 7000, arbF: 30000, arbR: 20000 },
  brakes: { maxF: 3000, maxR: 1700, handbrake: 1900 },
  tireF: { ...ferrari.tireF, mu: 1.42, loadSens: 0.16, kappaPeak: 0.12, alphaPeak: 0.14 },
  tireR: { ...ferrari.tireR, mu: 1.48, loadSens: 0.16, kappaPeak: 0.12, alphaPeak: 0.14 },
  aero: { cdAx: 0.74, cdAy: 2.6, cdAz: 3.5, clAf: 0.62, clAr: 0.92, cpZ: -0.35 },
  drivetrain: { type: 'RWD', diffR: { preload: 220, power: 0.45, k: 140 } },
  engine: { ...ferrari.engine, torque: ferrari.engine.torque.map(([r, t]) => [r, Math.round(t * 1.04)]), sound: { ...ferrari.engine.sound, intake: 1.15, mech: 0.9, pops: 0.7, pipe: [0.0013, 0.18] } },
});


const concept = mk({
  id: 'cx1', name: 'Khronos Concept CX-1', short: 'Concept CX-1', maker: 'Khronos',
  tagline: 'Hypercar électrique · 2 moteurs · transmission intégrale · 780 kW',
  model: 'concept',
  mass: 2090, inertia: [3500, 3900, 880], dims: { len: 4.85, wid: 2.0, hgt: 1.25 },
  cgHeight: 0.50, wheelbase: 2.8, frontWeight: 0.469, trackF: 1.953, trackR: 1.966, wheelRadius: 0.385, wheelInertia: 2.2,
  susp: { restLen: 0.25, travelUp: 0.09, travelDown: 0.10, kF: 52000, kR: 62000, cBumpF: 3400, cRebF: 5500, cBumpR: 4000, cRebR: 6500, arbF: 26000, arbR: 18000, kStop: 450000, rcF: 0.07, rcR: 0.11 },
  steer: { maxAngle: 0.55, rate: 3.0, ackermann: 0.8, vRef: 9 },
  brakes: { maxF: 3300, maxR: 2000, handbrake: 1500 },
  engine: {
    // moteurs électriques : couple constant jusqu'à la vitesse de base puis puissance constante
    maxTorque: 1100, basePower: 780000, regen: 170, regenFade: 80, redline: 16000, idle: 0, inertia: 0.12, clutchCap: 4000, launchRpm: 0,
    torque: [[0, 1100], [6800, 1100], [16000, 465]],
    frictionBase: 0, frictionSlope: 0, idleGain: 0, idleMax: 0, sound: { layout: 'ev' },
  },
  gearbox: { ratios: [1.0], final: 7.6, reverse: 1.0, shiftTime: 0.0, efficiency: 0.95 },
  drivetrain: { type: 'EV', frontBias: 0.42, diffF: { preload: 100, power: 0.2, k: 100 }, diffR: { preload: 140, power: 0.3, k: 110 } },
  tireF: { mu: 1.26, fz0: 4800, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.16, muX: 1.08, muY: 0.92 },
  tireR: { mu: 1.30, fz0: 4800, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.16, muX: 1.10, muY: 0.90 },
  aero: { cdAx: 0.62, cdAy: 2.7, cdAz: 3.6, clAf: 0.25, clAr: 0.42, cpZ: -0.3 },
  paints: ['#c8102e', '#f2f4f7', '#0d0f12', '#3b4bd6', '#13a37f', '#f59e0b', '#6b7280', '#7c3aed'],
  cam: { hood: [0, 0.70, 1.05], cockpit: [0.0, 0.50, 0.40], bumper: [0, -0.14, 2.42], drone: [0, 4.6, -8.8] },
});

// ---------------------------------------------------------------------------------------------------------------------------
// Préparations : mêmes carrosseries (modèles 3D), comportements très différents.
// ---------------------------------------------------------------------------------------------------------------------------
const scaleTorque = (t, k) => t.map(([r, v]) => [r, Math.round(v * k)]);

// Ferrari biturbo à transmission intégrale : turbo avec temps de réponse (poussée progressive), motricité maximale, lourde et stable
const biturbo = mk({
  ...ferrari, id: 'f458t', name: 'Ferrari 458 Italia — Biturbo 4×4', short: '458 Biturbo 4×4', tagline: 'V8 biturbo · transmission intégrale · 740 ch · motricité redoutable',
  mass: 1640, inertia: [2400, 2500, 630], frontWeight: 0.46,
  engine: { ...ferrari.engine, torque: scaleTorque(ferrari.engine.torque, 0.93), redline: 8200, launchRpm: 5600, turbo: { minRpm: 2000, fullRpm: 4200, lag: 0.4, gain: 0.40 }, sound: { cyl: 8, layout: 'flat8', character: 'turbo', intake: 1.25, mech: 0.4, pops: 0.55, pipe: [0.0028, 0.34] } },
  gearbox: { ...ferrari.gearbox, ratios: [3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69], final: 4.9 },
  drivetrain: { type: 'AWD', frontBias: 0.36, diffF: { preload: 90, power: 0.2, k: 100 }, diffR: { preload: 150, power: 0.35, k: 120 } },
  susp: { ...ferrari.susp, kF: 46000, kR: 60000 },
  aero: { ...ferrari.aero, cdAx: 0.80 },
  tireF: { ...ferrari.tireF, mu: 1.28 }, tireR: { ...ferrari.tireR, mu: 1.32 },
  paints: ['#1d4ed8', '#e8e8ea', '#101114', '#c8102e', '#f59e0b', '#0f766e', '#7c3aed', '#7d8a96'],
});

// Ferrari « Drift » : propulsion à gros couple, différentiel quasi bloqué, pneus arrière peu adhérents, grand angle de braquage
const drift = mk({
  ...ferrari, id: 'f458d', name: 'Ferrari 458 Italia — Drift', short: '458 Drift', tagline: 'Propulsion · différentiel bloqué · braquage maximal · fait glisser',
  mass: 1500, inertia: [2200, 2300, 590], frontWeight: 0.44,
  steer: { ...ferrari.steer, maxAngle: 0.72, rate: 4.2 },
  engine: { ...ferrari.engine, torque: ferrari.engine.torque.map(([r, t]) => [r, Math.round(t * (r < 5000 ? 1.12 : 1.02))]), sound: { ...ferrari.engine.sound, intake: 0.9, mech: 0.7, pops: 1.0, pipe: [0.0032, 0.36] } },
  drivetrain: { type: 'RWD', diffR: { preload: 300, power: 0.8, k: 180 } },
  tireF: { ...ferrari.tireF, mu: 1.28 }, tireR: { ...ferrari.tireR, mu: 1.12, loadSens: 0.13 },
  susp: { ...ferrari.susp, kF: 50000, kR: 48000, arbF: 26000, arbR: 12000 },
  aero: { ...ferrari.aero, clAf: 0.30, clAr: 0.60 },
  paints: ['#f1c40f', '#e8590c', '#101114', '#e8e8ea', '#7c3aed', '#13a37f', '#c8102e', '#1f4ea6'],
});

// Ferrari « Route » : puissance réduite, pneus routiers, suspension souple, sous-vireuse et tolérante : pour apprendre
const route = mk({
  ...ferrari, id: 'f458r', name: 'Ferrari 458 Italia — Route', short: '458 Route', tagline: 'Version routière · 550 ch · pneus de route · stable et tolérante',
  mass: 1600, inertia: [2380, 2480, 615], frontWeight: 0.44,
  engine: { ...ferrari.engine, torque: scaleTorque(ferrari.engine.torque, 0.96), redline: 8500, sound: { ...ferrari.engine.sound, intake: 0.7, mech: 0.35, pops: 0.05, pipe: [0.0045, 0.30] } },
  susp: { ...ferrari.susp, kF: 34000, kR: 46000, cBumpF: 2200, cRebF: 3600, cBumpR: 2900, cRebR: 4700, arbF: 24000, arbR: 10000 },
  tireF: { ...ferrari.tireF, mu: 1.08, kappaPeak: 0.13, alphaPeak: 0.19 }, tireR: { ...ferrari.tireR, mu: 1.06, kappaPeak: 0.13, alphaPeak: 0.19 },
  aero: { ...ferrari.aero, clAf: 0.18, clAr: 0.28 },
  brakes: { maxF: 2300, maxR: 1350, handbrake: 1700 },
  drivetrain: { type: 'RWD', diffR: { preload: 60, power: 0.1, k: 80 } },
  paints: ['#e8e8ea', '#1f4ea6', '#101114', '#7d8a96', '#2d7a4b', '#b3141a', '#f1c40f', '#e8590c'],
});

// Concept « Time Attack » : slicks, énorme appui, plus léger : le plus rapide en courbe
const taConcept = mk({
  ...concept, id: 'cx1t', name: 'Khronos Concept CX-1 — Time Attack', short: 'CX-1 Time Attack', tagline: 'Slicks · appui aérodynamique maximal · 830 kW · allégée',
  mass: 1880, inertia: [3150, 3500, 790],
  engine: { ...concept.engine, basePower: 830000, maxTorque: 1000, torque: [[0, 1000], [8000, 1000], [16000, 430]], sound: { layout: 'ev', poles: 7 } },
  tireF: { ...concept.tireF, mu: 1.52, kappaPeak: 0.12, alphaPeak: 0.14 }, tireR: { ...concept.tireR, mu: 1.58, kappaPeak: 0.12, alphaPeak: 0.14 },
  aero: { cdAx: 0.74, cdAy: 2.7, cdAz: 3.6, clAf: 0.70, clAr: 1.05, cpZ: -0.3 },
  susp: { ...concept.susp, kF: 70000, kR: 84000, arbF: 34000, arbR: 24000 },
  brakes: { maxF: 3700, maxR: 2300, handbrake: 1500 },
  paints: ['#f2f4f7', '#f59e0b', '#0d0f12', '#c8102e', '#3b4bd6', '#13a37f', '#7c3aed', '#6b7280'],
});

// Concept « Propulsion » : tout le couple sur l'essieu arrière : survireuse, spectaculaire, exigeante
const rwdConcept = mk({
  ...concept, id: 'cx1r', name: 'Khronos Concept CX-1 — Propulsion', short: 'CX-1 Propulsion', tagline: 'Électrique propulsion · 590 kW · survireuse · exigeante',
  mass: 1990, inertia: [3550, 3950, 890], frontWeight: 0.455,
  engine: { ...concept.engine, basePower: 590000, maxTorque: 950, torque: [[0, 950], [6000, 950], [16000, 355]], sound: { layout: 'ev', poles: 13 } },
  drivetrain: { type: 'EV', frontBias: 0, diffF: null, diffR: { preload: 160, power: 0.35, k: 120 } },
  tireR: { ...concept.tireR, mu: 1.26 },
  paints: ['#13a37f', '#f59e0b', '#0d0f12', '#f2f4f7', '#7c3aed', '#c8102e', '#3b4bd6', '#6b7280'],
});

// ---------------------------------------------------------------------------------------------------------------------------
// Modèles 3D convertis (tools/import_car.mjs) : empattement, voies, rayon de roue et dimensions mesurés sur le modèle.
// ---------------------------------------------------------------------------------------------------------------------------
const aventador = mk({
  id: 'av1', name: 'Lamborghini Aventador', short: 'Aventador', maker: 'Lamborghini',
  tagline: 'V12 6,5 L atmosphérique · 770 ch · transmission intégrale · 8 500 tr/min',
  model: 'aventador',
  mass: 1700, inertia: [2500, 2800, 700], dims: { len: 4.97, wid: 2.25, hgt: 1.123 },
  cgHeight: 0.45, wheelbase: 2.70, frontWeight: 0.43, trackF: 1.784, trackR: 1.822, wheelRadius: 0.332, wheelInertia: 1.8,
  susp: { restLen: 0.23, travelUp: 0.08, travelDown: 0.09, kF: 56000, kR: 76000, cBumpF: 3600, cRebF: 5400, cBumpR: 4600, cRebR: 7000, arbF: 30000, arbR: 18000, kStop: 430000, rcF: 0.06, rcR: 0.09 },
  brakes: { maxF: 3200, maxR: 1900, handbrake: 1800 },
  engine: {
    torque: [[0, 0], [1000, 380], [2000, 500], [3000, 560], [4000, 610], [5000, 670], [6000, 710], [6750, 720], [7500, 700], [8500, 640], [9000, 560]],
    idle: 950, redline: 8500, inertia: 0.28, frictionBase: 32, frictionSlope: 0.05, idleGain: 0.6, idleMax: 140,
    clutchCap: 1200, launchRpm: 5000,
    sound: { cyl: 12, layout: 'v12', character: 'screamer', intake: 1.2, mech: 0.7, pops: 0.7, pipe: [0.0017, 0.26] },
  },
  gearbox: { ratios: [3.91, 2.44, 1.81, 1.46, 1.19, 0.97, 0.84], final: 3.54, reverse: 2.93, shiftTime: 0.06 },
  drivetrain: { type: 'AWD', frontBias: 0.3, diffF: { preload: 80, power: 0.18, k: 100 }, diffR: { preload: 170, power: 0.35, k: 130 } },
  tireF: { mu: 1.36, fz0: 4300, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.15, muX: 1.08, muY: 0.94 },
  tireR: { mu: 1.44, fz0: 4300, loadSens: 0.14, kappaPeak: 0.11, alphaPeak: 0.15, muX: 1.10, muY: 0.92 },
  aero: { cdAx: 0.78, cdAy: 2.7, cdAz: 3.6, clAf: 0.34, clAr: 0.58, cpZ: -0.4 },
  paints: ['#13235c', '#e8590c', '#f1c40f', '#2f8f3a', '#e8e8ea', '#101114', '#c8102e', '#6b7280'],
  cam: { hood: [0, 0.56, 1.35], cockpit: [0.36, 0.47, 0.11], bumper: [0, -0.18, 2.45], drone: [0, 4.5, -8.8] },
});

const skyline = mk({
  id: 'sk70', name: 'Nissan Skyline 2000 GT-R (1970)', short: 'Skyline 1970', maker: 'Nissan',
  tagline: 'Légende préparée · 6 en ligne · propulsion · 280 ch · 1 100 kg · conduite à droite',
  model: 'skyline',
  mass: 1120, inertia: [1250, 1500, 380], dims: { len: 4.40, wid: 1.74, hgt: 1.256 },
  cgHeight: 0.48, wheelbase: 2.57, frontWeight: 0.53, trackF: 1.43, trackR: 1.43, wheelRadius: 0.298, wheelInertia: 1.1,
  susp: { restLen: 0.21, travelUp: 0.09, travelDown: 0.10, kF: 32000, kR: 30000, cBumpF: 2100, cRebF: 3300, cBumpR: 2000, cRebR: 3200, arbF: 16000, arbR: 8000, kStop: 320000, rcF: 0.06, rcR: 0.11 },
  steer: { maxAngle: 0.62, rate: 3.2, ackermann: 0.8, vRef: 9 },
  brakes: { maxF: 1650, maxR: 950, handbrake: 1400 },
  engine: {
    torque: [[0, 0], [1000, 150], [2000, 210], [3000, 250], [4000, 275], [5000, 295], [6000, 300], [7000, 280], [8000, 245], [8500, 210]],
    idle: 950, redline: 8000, inertia: 0.17, frictionBase: 18, frictionSlope: 0.032, idleGain: 0.6, idleMax: 90,
    clutchCap: 550, launchRpm: 4800,
    sound: { cyl: 6, layout: 'i6', character: 'carbu', intake: 1.6, mech: 1.1, pops: 0.6, pipe: [0.0042, 0.40] },
  },
  gearbox: { ratios: [2.96, 1.90, 1.38, 1.07, 0.86], final: 4.44, reverse: 3.2, shiftTime: 0.14 },
  drivetrain: { type: 'RWD', diffR: { preload: 110, power: 0.4, k: 110 } },
  tireF: { mu: 1.10, fz0: 2900, loadSens: 0.15, kappaPeak: 0.12, alphaPeak: 0.17, muX: 1.03, muY: 0.94 },
  tireR: { mu: 1.16, fz0: 2900, loadSens: 0.15, kappaPeak: 0.12, alphaPeak: 0.17, muX: 1.05, muY: 0.92 },
  aero: { cdAx: 0.82, cdAy: 2.4, cdAz: 3.1, clAf: 0.05, clAr: 0.14, cpZ: -0.3 },
  paints: ['#6e0f45', '#c9ccd1', '#c8102e', '#e8e8ea', '#101114', '#1d3b5c', '#2d5a45', '#b9892f'],
  cam: { hood: [0, 0.60, 0.75], cockpit: [-0.363, 0.43, -0.29], bumper: [0, -0.14, 2.15], drone: [0, 4.4, -8.4] },
});

export const CARS = { av1: aventador, sk70: skyline, f458: ferrari, f458p: pista, f458t: biturbo, f458d: drift, f458r: route, cx1: concept, cx1t: taConcept, cx1r: rwdConcept };
export const CAR_LIST = [ferrari, pista, route, biturbo, drift, aventador, skyline, concept, taConcept, rwdConcept];
