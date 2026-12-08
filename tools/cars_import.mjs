// Réglages d'import par modèle (voir import_car.mjs). Sources : Objaverse (modèles Sketchfab sous CC-BY).
// Les fichiers d'origine ne sont pas livrés avec le jeu (50 à 75 Mo) : les télécharger puis indiquer leur dossier avec SRC=…
//   https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-147/36eb1fa54a0d4be695d4cd90c30f4ff1.glb  → aventador.glb
//   https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-051/b00cbb09d26449d3ae89f0ec3f534bfe.glb  → skyline70.glb
const SRC = process.env.SRC || new URL('./sources', import.meta.url).pathname;
const OUT = new URL('../assets/models', import.meta.url).pathname;

export default {
  aventador: {   // « Lamborghini Aventador with Interior », blackcube4, CC-BY 4.0
    src: `${SRC}/aventador.glb`, out: OUT, wheelbase: 2.70, cgHeight: 0.45, radius: 0.332, budget: [150000, 36000, 9000],
    steerBox: { c: [0.360, 0.712, 1.848], r: [0.19, 0.18, 0.10], from: /^Interior$/ },
    front: /^Headlights$/, rear: /^Taillights$/,
    wheels: /^(Wheels|Tires|Brake disk new)$/, calipers: /^Brake$/,
    cabin: /^(Interior|Inner door|Display|Seam|Window base|Rear mirror|Sticker)/,
    steerSearch: /^(Interior|Display|Seam|Sticker)/,
    paint: /^Body$/, glass: /^Window_Glass$/, lens: /^(Glass_Lights|Front_Light_Lens)$/, head: /^Front_Light$/, tail: /^Red_Lights$/, disc: /^Brake_disk$/,
    tint: { Mirror: [0.10, 0.11, 0.13] },
  },
  skyline: {     // « 1970 Nissan Skyline - High Poly Interior », marc.edouard.lepine17, CC-BY 4.0
    src: `${SRC}/skyline70.glb`, out: OUT, wheelbase: 2.57, cgHeight: 0.48,
    front: /^Sterring_Wheel$/, rear: /^Rear_Seat$/,
    wheels: /^Wheels$/,
    cabin: /^(Doors|Rear_Seat|Floor_Fire|Seats|Sterring_Wheel|Roll_Cage|Body_Inside|Interior_Parts|Dash)$/,
    steer: /^Sterring_Wheel$/,
    paint: /^Body$/, glassNodes: /^Windows$/, drop: /^(NOS|Coilover)$/,
    // ailes élargies et becquet roses peints dans la texture : rattachés à la peinture pour suivre la couleur choisie
    paintTexel: { mats: /^(Parts|Bumper)$/, is: (r, g, b) => r > 100 && b > 45 && g < r * 0.4 && b > g * 1.5 },
  },
};
