#!/usr/bin/env python3
"""Fabrique src/sim/circuit3_points.json (Le Mans) à partir de données publiques.

  python3 -I tools/lemans_data.py <overpass.json> <sortie.json>

<overpass.json> : réponse d'Overpass (OpenStreetMap, ODbL) à la requête
  [out:json];relation(2126739);out body;>;out body qt;
Le relief vient du service d'altimétrie de l'IGN (RGE ALTI, Licence Ouverte).
Repère du jeu : x = est, z = SUD (avec z = nord la carte serait vue en miroir).
"""
import json, math, sys, urllib.request

REL, WIDTH_STEP, SIZE, GRID = 2126739, 12.0, 6400, 100
START_AFTER_PIT_ENTRY = 195.0     # ligne de départ : distance après la fin du virage du Raccordement
M = 111320.0

d = json.load(open(sys.argv[1]))
nodes = {e['id']: (e['lat'], e['lon']) for e in d['elements'] if e['type'] == 'node'}
ways = {}
for e in d['elements']:
    if e['type'] == 'way':
        w = ways.setdefault(e['id'], {'nodes': e['nodes'], 'tags': {}})
        w['tags'].update(e.get('tags', {}))
rel = next(e for e in d['elements'] if e['type'] == 'relation' and e['id'] == REL)
pool = [ways[m['ref']] for m in rel['members'] if m['type'] == 'way' and m.get('role', '') != 'pit_lane']

# assemblage de la boucle, dans le sens des sens uniques
loop, used, reversed_oneway = list(pool[0]['nodes']), {0}, 0
marks = [(0, pool[0]['tags'].get('name', ''))]
while loop[-1] != loop[0]:
    end = loop[-1]
    cand = [(i, w['nodes']) for i, w in enumerate(pool) if i not in used and w['nodes'][0] == end]
    if not cand:
        cand = [(i, w['nodes'][::-1]) for i, w in enumerate(pool) if i not in used and w['nodes'][-1] == end]
        if cand and pool[cand[0][0]]['tags'].get('oneway') == 'yes':
            reversed_oneway += 1
    i, ns = cand[0]
    marks.append((len(loop) - 1, pool[i]['tags'].get('name', '')))
    used.add(i)
    loop += ns[1:]

lats = [nodes[n][0] for n in loop]; lons = [nodes[n][1] for n in loop]
lat0, lon0 = (min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2
KX = M * math.cos(math.radians(lat0))
raw = [((nodes[n][1] - lon0) * KX, -(nodes[n][0] - lat0) * M) for n in loop[:-1]]

def resample(p, step):
    n = len(p); cum = [0.0]
    for i in range(n):
        cum.append(cum[-1] + math.dist(p[i], p[(i + 1) % n]))
    total = cum[-1]; m = round(total / step); out = []; j = 0
    for k in range(m):
        s = k * total / m
        while cum[j + 1] < s:
            j += 1
        f = (s - cum[j]) / max(cum[j + 1] - cum[j], 1e-9)
        a, b = p[j], p[(j + 1) % n]
        out.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
    return out, total, cum

_, total, cum = resample(raw, 2.0)
names = [(cum[i], n) for i, n in marks]
def s_of(name):
    return next(s for s, n in names if n == name)
s_start = s_of('Virage du Raccordement') + START_AFTER_PIT_ENTRY

dense, total, _ = resample(raw, 2.0)
n = len(dense)
ker = [math.exp(-0.5 * (k * 2.0 / 4.0) ** 2) for k in range(-6, 7)]
ks = sum(ker)
smooth = [tuple(sum(dense[(i + k - 6) % n][c] * ker[k] for k in range(13)) / ks for c in (0, 1)) for i in range(n)]
r = round(s_start / total * n)
smooth = smooth[r:] + smooth[:r]
pts, length, _ = resample(smooth, WIDTH_STEP)

corners = {}
for s, name in names:
    if name and name not in corners:
        corners[name] = round((s - s_start) % total)

# relief réel : grille d'altitudes sur tout le monde du jeu
side = SIZE // GRID + 1
gx = [-SIZE / 2 + i * GRID for i in range(side)]
ll = [(lon0 + x / KX, lat0 - z / M) for z in gx for x in gx]
heights = []
for a in range(0, len(ll), 4500):
    part = ll[a:a + 4500]
    body = {'lon': '|'.join('%.6f' % p[0] for p in part), 'lat': '|'.join('%.6f' % p[1] for p in part),
            'resource': 'ign_rge_alti_wld', 'delimiter': '|', 'zonly': 'true'}
    req = urllib.request.Request('https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json',
                                 data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'User-Agent': 'asset-fetch/1.0'})
    with urllib.request.urlopen(req, timeout=120) as res:
        heights += json.load(res)['elevations']
assert len(heights) == side * side and all(isinstance(h, (int, float)) and -10 < h < 500 for h in heights), 'altitudes inattendues'

json.dump({'points': [[round(x, 1), round(z, 1)] for x, z in pts], 'corners': corners,
           'relief': {'size': SIZE, 'step': GRID, 'n': side, 'h': [round(h, 1) for h in heights]}},
          open(sys.argv[2], 'w'), separators=(',', ':'), ensure_ascii=False)

# ---- contrôles ----
print('longueur %.0f m, %d points, sens uniques parcourus à l\'envers : %d' % (length, len(pts), reversed_oneway))
xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
print('emprise x %.0f..%.0f  z %.0f..%.0f  altitudes %.0f..%.0f m' % (min(xs), max(xs), min(zs), max(zs), min(heights), max(heights)))
for name, s in sorted(corners.items(), key=lambda t: t[1]):
    print('  %6d  %s' % (s, name))
