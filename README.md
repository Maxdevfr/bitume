# BITUME — simulation de conduite

Un jeu de voiture réaliste qui tourne dans le navigateur (WebGL2) : aucune installation de moteur de jeu,
fonctionne sur la plupart des PC Linux (testé sur Fedora avec Chromium et Firefox, GPU Intel intégré).

## Lancer

```bash
./lancer.sh            # serveur local + navigateur (mode application si Chromium/Chrome est présent)
# ou, à la main :
python3 serve.py       # puis ouvrir http://localhost:8765
```

Prérequis : Python 3 (serveur HTTP local, indispensable : les modules ES et les modèles 3D ne se chargent pas en `file://`)
et un navigateur récent avec WebGL2 (Chromium, Chrome, Firefox, Edge). Aucune connexion Internet n'est nécessaire : tout est local.
`./install-menu.sh` ajoute BITUME au menu des applications (GNOME/KDE).

## Jouer à plusieurs (réseau local)

1. Sur ta machine : lancer le jeu, menu **Réseau local**. Une adresse s'affiche (par ex. `http://192.168.1.42:8777`).
2. Sur les autres ordinateurs (même Wi-Fi ou même box) : ouvrir cette adresse dans le navigateur. Rien à installer.
3. Chacun choisit pseudo et voiture ; l'hôte règle circuit, tours et IA puis appuie sur **Départ**.

Les joueurs forment une équipe contre les IA (classement aux points moyens). Échap n'arrête pas la course : l'IA tient le volant.
Chaque fenêtre de joueur doit rester **visible** : masquée, le navigateur la met en sommeil, sa voiture se fige sur la piste (et les IA aussi, chez l'hôte).
Le jeu n'est visible sur le réseau que pendant qu'une partie est ouverte, sans mot de passe : à réserver à un réseau de confiance.
Avec le partage de connexion d'un téléphone, cela passe en général aussi. Il faut un clavier ou une manette (pas de commandes tactiles). Un Wi-Fi « invité » isole souvent les appareils : les joueurs ne s'y voient pas.

## Ce que contient le jeu

* **Physique de conduite réelle** (pas de moteur externe) : corps rigide 6 degrés de liberté à 240 Hz, 4 suspensions
  (ressort, amortisseur bosse/détente, barre anti-roulis, butée), **modèle de pneu de type Pacejka** avec ellipse de friction
  (glissement combiné), sensibilité à la charge, surfaces (asphalte, kerb, herbe, terre, sable, gravier, eau),
  moteur (courbe de couple, régime limiteur, inertie), **embrayage, boîte 7 rapports** (auto ou manuelle), différentiel à glissement limité,
  aérodynamique (traînée, appui avant/arrière, dérive latérale), ABS, antipatinage, aide au contre-braquage.
  Réglages calés sur des données réelles : Ferrari 458 → 0-100 km/h ≈ 3,9 s, 328 km/h, 100-0 en 30 m, ≈ 1,07 g en virage ; Concept CX-1 → 3,1 s, 304 km/h.
* **Voitures** (10, à la conduite très différente ; quatre modèles 3D complets, intérieur et extérieur) :
  * **Lamborghini Aventador** : V12 atmosphérique 770 ch, transmission intégrale, afficheur numérique ;
  * **Nissan Skyline 2000 GT-R 1970** préparée : six en ligne, propulsion, conduite à droite, sept cadrans à aiguilles ;
  * sur la **Ferrari 458 Italia** : **Italia** (570 ch), **Pista** (allégée, slicks, appui), **Route** (550 ch, tolérante), **Biturbo 4×4** (740 ch, turbo à temps de réponse, transmission intégrale) et **Drift** (différentiel bloqué, braquage maximal) ;
  * sur le **Concept CX-1** (hypercar électrique) : **CX-1** (1 060 ch, 4×4), **Time Attack** (slicks, appui maximal) et **Propulsion** (802 ch, survireuse).
  Chaque voiture a sa propre fiche physique (masse, suspension, pneus, aérodynamique, moteur, transmission) et son propre son ; `node tests/cars.test.mjs` compare accélération, vitesse de pointe, freinage et adhérence, et `tests/world.test.mjs` fait boucler l'IA sur chaque circuit avec chacune. Records et fantômes sont enregistrés par voiture. Les modèles 3D sont partagés entre les préparations. Les voitures importées sont converties par `tools/import_car.mjs` (repère, roues, volant, matériaux, trois niveaux de détail). Phares : 700 cd (`NightLights.beamI`) ; au-delà, la chaussée devant le capot sature en aplat blanc vu de l'habitacle.
* **Arbres en 3D** près de la caméra (images au loin), **ombres au sol** même en qualité Bas.
* **Course** : aspiration derrière les autres voitures, écarts en direct, annonces de dépassement et de dernier tour, podium à l'arrivée.
* **Rétroviseurs** : vraies glaces dans les habitacles qui en ont (458, Aventador), bandeau en haut sinon et en course (touche G).
* **Intro de démarrage** : « appuyez sur une touche », cinq feux, trois plans sur votre voiture avec le moteur, titre puis menu animé. N'importe quelle touche la passe ; une fois par session (`?intro=0` la coupe, `?intro=1` la force).
* **Le Mans (Sarthe)** : le grand tracé de 13,6 km (OpenStreetMap) sur le relief réel (IGN), avec glissières, grillages, piles de pneus, campings, grande roue et passerelle en forme de pneu. Un tour par défaut.
* **Trois circuits**, choisis dans le menu (Course / Contre-la-montre / Balade libre ; le jeu se recharge pour construire le nouveau monde) : **Montagne** (4 km, rapide, relief vallonné et massifs au nord-est) et **Corniche** (3,1 km, technique : longue ligne droite, grand droit, épingle, enchaînement en S ; 39 m de dénivelé, paysage différent). Chaque circuit est généré à partir d'une spline fermée (relief, dévers, vibreurs, glissières, ligne de départ), avec ses propres murs, tribunes et panneaux ; les records et fantômes sont enregistrés par circuit et par voiture. Ajouter un circuit : un fichier de points + une entrée dans `src/sim/tracks.js`, puis `node tools/check_track.mjs <fichier.json> <largeur>` (longueur, rayon minimal, écart entre tronçons) et `node tests/world.test.mjs` (relief + un tour d'IA sur chaque circuit). Le monde fait 4,8 km × 4,8 km (collines, montagnes, mer, forêts) et l'on peut rouler partout.
* **Voitures IA** : modèle complet (216 k triangles) à moins de 20 m, intermédiaire jusqu'à 60 m, léger au-delà (avant : le modèle intermédiaire dès 8 m, taché et facetté).
* **Précompilation des shaders** : au chargement et à chaque changement de préréglage, tous les shaders sont compilés (objets cachés compris, soleil/lune hors champ, combiné d'instruments, phares allumés ou non) ; avant, chaque première apparition coûtait une image de ~45 ms.
* **Ciel / reflets** : l'environnement d'éclairage n'est recalculé que si le ciel change (cubemap 128, ≤ 1 fois / 2,5 s en transition, dérive des nuages toutes les 90 s) : l'ancien recalcul toutes les 12 s causait une image de 40-70 ms, un petit saut périodique.
* **Anticrénelage** : MSAA natif sur le contexte WebGL dans tous les préréglages (bords de carrosserie nets même en Bas, sans coût mesurable sur GPU Intel) ; `?aa=0` le désactive.
* **Vibreurs et gomme** : vibreurs rouge et blanc à rayures nettes à l'intérieur des virages ; ligne de gomme sombre (bande + traces de roues) le long de la trajectoire idéale, plus marquée dans les virages et les zones de freinage, dessinée par un ruban peu coûteux.
* **Limites de piste et écart** : un tour est **invalidé** (contre-la-montre) quand les 4 roues quittent la route (herbe, terre, sable, gravier ; l'asphalte de dégagement et les vibreurs sont tolérés) ou après un replacement (R) ; en course, une sortie complète coûte **+2 s** (au plus une toutes les 5 s, ajoutées au temps d'arrivée). Le chrono du contre-la-montre part de la ligne (tour lancé), le fantôme est aligné sur la ligne, et l'**écart en direct au meilleur tour** s'affiche dans le panneau des temps (vert = en avance).
* **Modes** : course (départ arrêté, 1 à 8 tours, 3 à 7 adversaires, 4 niveaux), contre-la-montre (avec **fantôme** de votre meilleur tour,
  sauvegardé), balade libre (heure et météo au choix).
* **IA** : ligne de course calculée automatiquement (minimisation de la courbure), freinage anticipé, évitement et dépassements ;
  les pilotes IA utilisent exactement la même physique que vous.
* **Ambiance** : cycle jour/nuit (soleil, lune, étoiles, phares, lampadaires), météo (dégagé, nuageux, pluie avec route mouillée et adhérence réduite, brouillard),
  ombres, réflexions, bloom, étalonnage des couleurs, traces de gomme, fumée de pneus, poussière, étincelles, flammes à l'échappement, flou de vitesse.
* **Paysage réaliste** : arbres, buissons et touffes d'herbe tirés de modèles 3D photographiés (Poly Haven), affichés sur des cartes croisées lissées ; ciel photographié en pleine journée par temps clair, fondu dans le ciel calculé matin et soir, la nuit et sous la pluie ; montagnes avec ravines, forêts et voile atmosphérique.
* **Décor du circuit** : portique de départ avec feux qui s'allument pendant le compte à rebours, tribunes avec public, stands éclairés la nuit,
  panneaux et bâches de sponsors (fictifs), murs de pneus, cônes, postes de commissaires, passerelle ; autour : forêts, village, éoliennes, phare, montagnes enneigées.
* **Son synthétisé** (aucun fichier audio) : chaque moteur (V8, V12, six en ligne, électrique…) modélisé par ses impulsions de combustion, admission, échappement, pétarades au lâcher, crissements, vent, pluie, chocs, klaxon.
* **Caméras** : poursuite, **intérieur** (œil à hauteur du conducteur aligné sur le volant, tête qui suit les accélérations, regard qui anticipe les virages, regard libre à la souris ou au stick droit), capot, pare-chocs, drone, mode photo. Compteur, mini-carte, chronos, télémétrie (T).
* **Habitacle, jour et nuit** : cuir noir satiné (volant, sièges), garnitures mates en Lambert, tableau de bord plus lisible de jour ; la nuit l'habitacle s'assombrit nettement (il est à l'abri de la lune) avec une faible lumière d'ambiance ambrée autour d'instruments bien lisibles ; lune en disque net avec « mers » et halo, faisceaux de phares adoucis ; talus raides habillés de roche.
* **Habitacle** : en vue intérieure, le compteur 2D laisse la place à un combiné d'instruments intégré au tableau de bord — cadran de compte-tours jaune avec vitesse, rapport, LED de changement de rapport et témoins ABS/TC/frein à main/limiteur sur la Ferrari ; afficheur numérique (vitesse, puissance/récupération, régime) sur le Concept, instrument numérique sur l'Aventador, sept cadrans à aiguilles (vitesse, régime, eau, huile, essence, volts, horloge) rétroéclairés la nuit sur la Skyline. Les LED du volant de la Ferrari s'allument près de la zone rouge, et l'habitacle est faiblement éclairé la nuit.

## Commandes

| Action | Clavier | Manette |
|---|---|---|
| Accélérer / freiner | ↑ ↓ ou W S (Z S en AZERTY) | gâchettes droite / gauche |
| Direction | ← → ou A D (Q D en AZERTY) | stick gauche |
| Frein à main | Espace | X / B |
| Rapport sup. / inf. | Maj, E / Ctrl, Q (A en AZERTY) | RB / LB |
| Boîte automatique / manuelle | Tab | |
| Caméra suivante | C | Y |
| Vue intérieure (bascule) | V | |
| Regard libre (vue intérieure) | glisser la souris | stick droit |
| Replacer la voiture | R | Select |
| Phares / klaxon | L / H | |
| Rétroviseurs oui / non | G | |
| Pause | P ou Échap | Start |
| Mode photo | F (flèches pour tourner, W/S pour zoomer) | |
| Télémétrie | T | |
| Balade libre : heure / météo | N / J | |
| Menus | flèches + Entrée (← → règlent curseurs et listes) | croix + A, B = retour |

Les touches sont repérées par leur position physique : sur un clavier AZERTY, on joue en ZQSD sans rien régler ;
les écrans d'aide affichent le vrai nom des touches (Chromium/Chrome).

## Performances

Mesures (2 décembre 2026) sur un portable Intel Raptor Lake (GPU intégré, Chromium, balade libre, 1280×720) :
**~55 fps en « Bas », ~45 fps en « Moyen », ~30 fps en « Haut »** (ce dernier vise plutôt un GPU dédié) ;
en 1920×1080, le mode Auto stabilise vers 40 fps en baissant la résolution dynamique (≈ 0,8×). Ces chiffres sont des moyennes sur quelques secondes, sur une seule machine : à vérifier sur la vôtre (`?fps=1`).

* **Rendu** : brume atmosphérique (les montagnes lointaines se bleutent et s'éclaircissent), végétation moins saturée, habitacle sombre et moins lavé par le reflet du ciel, rétroviseurs ardoise, ombre de contact alignée sous les essieux. Le grain de film est statique : une version animée scintillait à chaque image dans les zones sombres (donnait l'impression que « tout tremble »).
* **Petites saccades** : l'écran affiche 60 images/s ; si une image coûte entre 17 et 33 ms, certaines restent affichées 2 fois plus longtemps que d'autres et le mouvement semble sauter, même si la physique (240 Hz, interpolée) est régulière. Le mode Auto cherche donc un vrai 60 i/s : il baisse d'abord la résolution (jusqu'à 0,7×), puis passe au préréglage **Bas** (qui tient 60 i/s sur le GPU intégré de test, écart ≤ 2 %), et seulement en dernier recours **verrouille l'affichage à 30 i/s** (cadence régulière, mais l'effet stroboscopique du décor est plus visible à grande vitesse). Choisir « Moyen » ou « Haut » à la main désactive cette adaptation : sur un GPU intégré, cela peut saccader. La mini-carte et le combiné d'instruments sont redessinés à 20 Hz (coût mesuré ≈ 0,5 ms).
* Qualité **Auto** par défaut : le jeu mesure ses images par seconde (après une période de chauffe), baisse d'abord la résolution dynamique,
  puis seulement en dernier recours le préréglage ; il ne monte qu'une fois en gamme, jamais en boucle.
* Préréglages Bas / Moyen / Haut / Ultra (résolution, ombres, MSAA, bloom, densité et distance des arbres, particules). Le plafond de résolution est absolu
  (Moyen = au plus 1 pixel rendu par pixel CSS, même sur écran HiDPI).
* `?q=bas` (ou `moyen`, `haut`, `ultra`) dans l'URL force un préréglage ; `?fps=1` affiche un compteur détaillé.
* Optimisations : relief en tuiles à 4 niveaux de détail, arbres instanciés par blocs, décor fixe fusionné par matériau, relief lointain en blocs 5×5, ombre des voitures en un seul maillage, voitures de l'IA fusionnées (LOD ~28 000 / ~7 000 triangles),
  physique sans allocation, aucune dépendance externe au démarrage.

## Organisation du dossier

```
index.html, lancer.sh, serve.py     démarrage
src/sim/      physique (vehicle, tire, collide, sim), monde (track, terrain, world), IA (ai), fiches voitures (cars)
src/render/   ciel/météo, relief, route, décor, voiture, caméras, effets
src/audio/    synthèse du son (AudioWorklet)
src/ui/       HUD et menus
src/net/      jeu en réseau local (salon, voitures des autres) ; le relais est dans serve.py
assets/       modèles 3D, textures, polices            vendor/three   three.js r187 (copie locale)
tests/        tests de la physique et du monde (Node)   tools/        scripts de préparation des assets
```

Tests (sans navigateur) : `node tests/physics.test.mjs` (accélération, freinage, adhérence, pente, mur…), `node tests/cars.test.mjs` (comparatif des 10 voitures) et `node tests/world.test.mjs` (relief, route, tour complet de l'IA, temps intermédiaires de l'écart).

## Crédits et licences

Voir `CREDITS.md`. Le Concept CX-1 est le « Car Concept » de Khronos (CC-BY 4.0, Eric Chadwick / DGG). Attention : la licence du modèle de la Ferrari 458
(auteur : vicent091036, via les exemples de three.js) n'a pas pu être revérifiée à la source ; à contrôler avant toute diffusion publique du jeu.

## Limites connues

* Trois circuits ; pas de dégâts mécaniques (les collisions sont physiques, pas de déformation de carrosserie).
* Le son est synthétique : il suit le régime et la charge mais n'égale pas des enregistrements réels.
* La manette et le volant n'ont pas pu être testés avec du vrai matériel pendant le développement (code basé sur la Gamepad API standard).
