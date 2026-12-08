# Crédits et licences

## Code
Tout le code de `src/` (physique, IA, génération du monde, rendu, audio, interface) est original (projet BITUME).
Il utilise **three.js r187** (MIT, © mrdoob et contributeurs) copié dans `vendor/three/` avec sa licence.

## Modèles 3D
| Élément | Auteur / source | Licence |
|---|---|---|
| Ferrari 458 Italia (`assets/models/ferrari_*.glb`, `ferrari_ao.png`) | vicent091036 (Sketchfab, modèle `57bf6cc56931426e87494f554df1dab6`), fourni dans les exemples de three.js (`examples/models/gltf/ferrari.glb`). LOD générés par `tools/make_ferrari_lods.mjs`. | **Non revérifiée** : la page Sketchfab n'est plus joignable ; les exemples three.js créditent l'auteur. À contrôler avant diffusion publique. |
| Concept CX-1 (`assets/models/concept_*.glb`) | « Car Concept » de Khronos, par Eric Chadwick (Darmstadt Graphics Group GmbH), 2024, d'après un modèle CC0 « Free Concept Car 004 » de Unity Fan. Textures réduites et LOD générés par `tools/make_concept_lods.mjs`. | CC-BY 4.0 (https://creativecommons.org/licenses/by/4.0/) — les logos Khronos sont exclus de la licence. |
| Lamborghini Aventador (`assets/models/aventador_*.glb`) | « Lamborghini Aventador with Interior » par **blackcube4**, https://sketchfab.com/3d-models/none-36eb1fa54a0d4be695d4cd90c30f4ff1. Modifié : mise à l'échelle, roues et volant séparés, matériaux regroupés, textures réduites, LOD (`tools/import_car.mjs`). | CC-BY 4.0 |
| Nissan Skyline 1970 (`assets/models/skyline_*.glb`) | « 1970 Nissan Skyline - High Poly Interior » par **marc.edouard.lepine17**, https://sketchfab.com/3d-models/none-b00cbb09d26449d3ae89f0ec3f534bfe. Modifié : mêmes traitements, bouteilles NOS et combinés filetés retirés, ailes et becquet rattachés à la peinture, cadrans remplacés par des cadrans animés. | CC-BY 4.0 |

Les modèles de l'Aventador et de la Skyline viennent de Sketchfab, récupérés via le jeu de données Objaverse (allenai/objaverse), qui relaie la licence déclarée par l'auteur. « Lamborghini », « Nissan », « Skyline » et « nismo » sont des marques de leurs détenteurs : les licences CC couvrent les modèles 3D, pas ces marques. À régler avant toute diffusion publique.

Modèles étudiés mais non retenus (style trop éloigné du réalisme visé) : Kenney Car Kit (CC0), pack Rgsdev (CC0), Quaternius Car Pack (CC0).

## Textures (CC0 — Poly Haven, https://polyhaven.com)
`asphalt_02`, `forrest_ground_01`, `rocky_terrain_02`, `brown_mud_dry`, `rock_face_03`, `gravelly_sand`.

## Végétation et ciel (CC0 — Poly Haven)
* `assets/textures/foliage.png` : images tirées des modèles 3D `fir_sapling_medium`, `pine_sapling_small`, `island_tree_02`, `tree_small_02`, `shrub_02`, `shrub_04`, `grass_medium_02` (voir `tools/bake_foliage.mjs`).
* `assets/models/trees.glb` (arbres 3D) et les cases d'arbres de `foliage.png` : dérivés de `island_tree_02`, `tree_small_02`, `fir_sapling_medium`, `pine_sapling_small` (voir `tools/import_trees.mjs`).
* `assets/textures/sky.jpg` : moitié haute du ciel `kloofendal_48d_partly_cloudy_puresky`, réduite.

## Circuit du Mans
| Élément | Source | Licence |
|---|---|---|
| Tracé (`src/sim/circuit3_points.json`, champ `points`) | © les contributeurs **OpenStreetMap** (relation 2126739), https://www.openstreetmap.org/copyright. Rééchantillonné et lissé (`tools/lemans_data.py`). | **ODbL 1.0** : ce fichier est une base de données dérivée, à redistribuer sous la même licence. |
| Relief (même fichier, champ `relief`) | **IGN**, RGE ALTI (service d'altimétrie de la Géoplateforme). | Licence Ouverte 2.0 |
| Pneus, murets, grillage (`assets/models/track/`) | Poly Haven : `old_tyre`, `concrete_road_barrier_02`, `modular_chainlink_fence`. Réduits (`tools/import_trackside.mjs`). | CC0 |
| Grande roue | « Ferris Wheel » par **KaitlynAndrus**, https://sketchfab.com/3d-models/none-217ecd30faa54f20b03d8f0ad9ece9ee. Modifié : réduit et mis à l'échelle. | CC-BY 4.0 |
| Caravane | « Large Caravan » par **rhcreations**, https://sketchfab.com/3d-models/none-bc096d0ad5c64ac1a48647200fd559c2. Modifié : réduit, textures remplacées par des couleurs. | CC-BY 4.0 |

« Le Mans » et « 24 Heures du Mans » sont liés à des marques de l'Automobile Club de l'Ouest ; ce projet n'est ni affilié ni approuvé. À régler avant toute diffusion publique.

## Polices (SIL Open Font License 1.1)
Orbitron (Matt McInerney) et Rajdhani (Indian Type Foundry), via Google Fonts.

## Divers
Les noms de pilotes IA et les sponsors affichés sur les panneaux sont fictifs. « Ferrari » est une marque de Ferrari S.p.A. ;
ce projet n'est ni affilié ni approuvé par elle.
