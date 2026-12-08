# Outils de préparation des assets (facultatif, non nécessaires pour jouer)

* `vendor.mjs` : copie three.js (build + add-ons) dans `vendor/three` — `node tools/vendor.mjs <chemin/node_modules/three>`.
* `make_ferrari_lods.mjs` : décode la Ferrari 458 (glTF Draco des exemples three.js) et produit 3 LOD (216 k / 28 k / 7 k triangles) ; les LOD IA sont soudés puis simplifiés (pas de décimation « sloppy », qui tachait la peinture).
* `make_concept_lods.mjs` : réduit les textures (WebP 1024) du Car Concept Khronos et produit des LOD sans intérieur pour l'IA (213 k / 16 k / 5 k triangles) en redonnant leur couleur aux flancs de pneus et aux disques.

Ces scripts demandent `npm i three @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp draco3dgltf`
(à installer à côté du script). Les fichiers sources (.glb d'origine) ne sont pas inclus : voir `CREDITS.md` pour leurs provenances.
* `check_track.mjs` : contrôle un tracé de circuit (longueur, rayon minimal, écart minimal entre tronçons éloignés) — `node tools/check_track.mjs <fichier.json> [largeur]`.

## Arbres 3D (`import_trees.mjs`)
`SRC=<dossier des modèles Poly Haven> OUT=assets node tools/import_trees.mjs` : fabrique `assets/models/trees.glb` (~2 900 triangles par arbre) et refait les cases d'arbres de `foliage.png`. À lancer **après** `bake_foliage.mjs`, qui écrit les mêmes cases.

## Végétation (`bake_foliage.mjs`)
`SRC=<dossier> node tools/bake_foliage.mjs` refait `assets/textures/foliage.png`. `<dossier>` contient un sous-dossier par modèle Poly Haven
(téléchargement « glTF 1k » sur polyhaven.com/a/<nom>, noms listés dans `CREDITS.md`). Après modification, reporter les proportions affichées
dans `TILES` de `src/render/foliage.js`.

## Le Mans (`lemans_data.py`, `import_trackside.mjs`)
* `python3 -I tools/lemans_data.py <overpass.json> src/sim/circuit3_points.json` : assemble le tracé (OpenStreetMap) et télécharge le relief (IGN).
* `SRC=<dossier> OUT=assets/models/track node tools/import_trackside.mjs` : pneus, muret, grillage, grande roue, caravane en versions légères.

## Importer une voiture (`import_car.mjs` + `cars_import.mjs`)
`SRC=<dossier des .glb d'origine> node tools/import_car.mjs tools/cars_import.mjs aventador` (ajouter `--analyse` pour lister les pièces,
les moyeux et les candidats volant). Sortie : `assets/models/<clé>_lod{0,1,2}.glb` en mode « native » de `carVisual.js`.
Ensuite : une entrée dans `MODELS` (carVisual.js), une fiche dans `cars.js` avec les mesures affichées par le script, et les crédits.
Pièges déjà rencontrés : vérifier que le groupe « roues » ne contient que des roues (sinon rayon et moyeux faux) ;
un modèle peut mettre le métal à 1 et le corriger par une texture (ignorée, tout devient noir) ;
au loin, une erreur de simplification trop large referme les vitres avec la peinture.

Diagnostic visuel : mode photo (`cameraRig.photo`, `photoYaw/Pitch/Dist`) et vue intérieure (`cameraRig.mode = 1`).
