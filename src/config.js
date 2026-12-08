// Préréglages de qualité graphique + paramètres sauvegardés (localStorage).
export const QUALITY = {
  bas:    { label: 'Bas',     scale: 0.75, maxScale: 1.0, shadow: 0,    msaa: 0, bloom: false, trees: 0.45, treeR: 420, tree3d: [70, 90], terrainRanges: [450, 1100, 2400], particles: 0.4, aniso: 2,  postFx: false, maxCars: 5 },
  moyen:  { label: 'Moyen',   scale: 1.0,  maxScale: 1.0, shadow: 2048, msaa: 0, bloom: true,  trees: 0.8,  treeR: 480, tree3d: [65, 90], terrainRanges: [450, 1050, 2500], particles: 0.7, aniso: 4,  postFx: true,  maxCars: 7 },
  haut:   { label: 'Haut',    scale: 1.0,  maxScale: 1.5, shadow: 2048, msaa: 4, bloom: true,  trees: 1.0,  treeR: 700, tree3d: [100, 240], terrainRanges: [650, 1500, 3200], particles: 1.0, aniso: 8,  postFx: true,  maxCars: 8 },
  ultra:  { label: 'Ultra',   scale: 1.25, maxScale: 2.0, shadow: 4096, msaa: 4, bloom: true,  trees: 1.0,  treeR: 900, tree3d: [130, 360], terrainRanges: [800, 1800, 3800], particles: 1.0, aniso: 16, postFx: true,  maxCars: 8 },
};

const KEY = 'bitume.settings.v1';
export const DEFAULTS = {
  quality: 'auto', lang: 'fr', units: 'kmh', fov: 62, volume: 0.8, music: 0.35, engineVol: 0.9,
  abs: true, tcs: true, automatic: true, autoReverse: true, steerSpeed: 1.0, counterSteer: 0.35, steerAssist: 0.9, difficulty: 0.85,
  laps: 3, aiCount: 5, track: 'montagne', car: 'f458', paint: 0, time: 15.5, weather: 'clair', shadows: true, mirror: true, camera: 0,
};
export function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) { return { ...DEFAULTS }; }
}
export function saveSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* stockage indisponible */ } }

export function loadRecords() { try { return JSON.parse(localStorage.getItem('bitume.records.v1') || '{}'); } catch (e) { return {}; } }
export function saveRecords(r) {
  // un fantôme du Mans pèse ~300 Ko : si le stockage est plein, on retire les plus anciens (les meilleurs temps restent)
  for (;;) {
    try { localStorage.setItem('bitume.records.v1', JSON.stringify(r)); return; }
    catch (e) {
      const ghosts = Object.values(r).filter((x) => x && x.ghost).sort((a, b) => (a.at || 0) - (b.at || 0));
      if (ghosts.length < 2) return;   // stockage indisponible
      ghosts[0].ghost = null;
    }
  }
}
