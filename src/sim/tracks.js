// Catalogue des circuits. Chaque circuit : tracé (points d'une spline fermée), largeur, murs, graine du relief et emplacements du décor.
// murs : [début s, fin s, côté (1 gauche, 2 droite, 3 les deux), distance depuis le bord] ; tribunes : [début s, longueur].
import P1 from './circuit_points.json' with { type: 'json' };
import P2 from './circuit2_points.json' with { type: 'json' };
import P3 from './circuit3_points.json' with { type: 'json' };   // Le Mans : tracé OpenStreetMap + relief IGN (tools/lemans_data.py)

export const TRACKS = {
  montagne: {
    id: 'montagne', name: 'Montagne', desc: 'Grand circuit rapide, 4 km, relief vallonné et massifs au nord-est.',
    points: P1.points, width: 14, seed: 7,
    walls: [[120, 980, 1, 11], [1450, 1560, 2, 9]],
    stands: [[250, 120], [480, 150], [750, 110]], bridgeS: 640,
    boards: [[60, 1], [330, -1], [600, -1], [900, -1], [1160, 1], [1480, -1], [2050, 1], [2560, -1], [3050, 1], [3420, -1], [3760, 1], [3960, -1]],
  },
  corniche: {
    id: 'corniche', name: 'Corniche', desc: 'Circuit technique, 3 km : longue ligne droite, grand droit, épingle et enchaînement en S.',
    points: P2.points, width: 12, seed: 23, offset: [-500, 400],
    walls: [[2915, 3100, 1, 11], [0, 509, 1, 11], [749, 869, 2, 9]],   // le départ est au milieu de la ligne droite
    stands: [[20, 100], [150, 120], [330, 100]], bridgeS: 2960,
    boards: [[2885, 1], [49, -1], [309, -1], [569, -1], [929, 1], [1249, -1], [1569, 1], [1899, -1], [2249, 1], [2549, -1], [2749, 1]],
  },
};

// Le Mans : glissières tout le long (7 m), dégagements élargis aux freinages, ligne droite des stands à part.
const LM = 13620, LC = P3.corners;
const lemansWalls = [
  [0, LM, 3, 7],
  ...['Chicane Dunlop', 'Tertre Rouge', 'Chicane Daytona', 'Chicane Michelin', 'Virage de Mulsanne', "Virage d'Arnage", 'Chicane Ford']
    .map((n) => [LC[n] - 140, LC[n] + 260, 3, 15]),
  [0, 460, 1, 9], [13480, LM, 1, 9], [0, 460, 2, 12], [13480, LM, 2, 12],
];
TRACKS.lemans = {
  id: 'lemans', name: 'Le Mans (Sarthe)', desc: 'Le grand tracé de la Sarthe : 13,6 km, la longue ligne droite des Hunaudières entre les pins, Mulsanne et Arnage.',
  points: P3.points, relief: P3.relief, corners: LC, width: 12, wide: [[20, 300, 15]], seed: 72, laps: 1,
  elev: { sigma: 45, maxGrade: 0.09, passes: 2, maxBank: 0.05 },
  forest: { bias: 0.2, conifer: 0.72, clear: 19 },
  walls: lemansWalls,
  stands: [[15, 120], [160, 130], [340, 90], [13050, 100]],
  clearings: [[0, 520, 1, 55], [0, 520, -1, 48], [13040, LM, 1, 55], [13480, LM, -1, 48]],
  pit: { s: 150, side: -1, off: 20 }, banners: [8, 455],
  bridgeS: 1010, bridge: 'tyre',
  village: { minH: 40, maxH: 90, count: 6 }, turbines: 0,
  sites: [
    { kind: 'ferris', s: 640, u: -90, r: 40 },
    { kind: 'camp', s: 1840, u: 62, r: 34 }, { kind: 'camp', s: 7700, u: 66, r: 34 }, { kind: 'camp', s: 10120, u: 60, r: 34 },
    { kind: 'camp', s: 11650, u: -58, r: 34 }, { kind: 'camp', s: 12800, u: 60, r: 34 },
  ],
  trackside: {
    concrete: [[13480, LM, -1], [0, 460, -1]],
    fences: [[13480, LM, 1], [0, 640, 1], [0, 460, -1], [13480, LM, -1], [700, 960, 1], [1650, 1860, 1], [3900, 4300, 1], [5880, 6260, -1],
      [7500, 7850, 1], [10050, 10250, 1], [11450, 11900, -1], [13040, 13480, 1]],
  },
  boards: [[600, -1], [1130, 1], [1850, -1], [2600, 1], [3500, -1], [4000, 1], [5200, -1], [5950, 1], [7000, -1], [7650, 1], [8600, -1], [9700, 1], [10250, -1], [11200, 1], [12300, -1], [12900, 1]],
};
export const DEFAULT_TRACK = 'montagne';
export const TRACK_LIST = Object.values(TRACKS);
export const trackDef = (id) => TRACKS[id] || TRACKS[DEFAULT_TRACK];
