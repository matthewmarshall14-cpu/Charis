#!/usr/bin/env python3
"""Build Charis's atlas data.

  data/atlas.json      places: name, location, kind, confidence and every verse that names them
  data/atlas-map.json  the base map: land, lakes and rivers, simplified

Sources (both free to reuse):
  OpenBible.info Bible Geocoding Data, CC BY 4.0
    git clone https://github.com/openbibleinfo/Bible-Geocoding-Data
  Natural Earth 1:10m land, lakes and rivers, public domain
    https://github.com/nvkelso/natural-earth-vector/tree/master/geojson

usage: build-atlas.py <Bible-Geocoding-Data dir> <natural-earth geojson dir> <charis dir>
"""
import json, os, re, sys
from shapely.geometry import shape, box, mapping
from shapely.ops import unary_union

geo, ne, out = sys.argv[1:4]

# ---- book order, from books.js (USFM codes in canonical order)
books_js = open(os.path.join(out, 'books.js'), encoding='utf8').read()
CODES = re.findall(r"\['[^']+','[^']+','([A-Z0-9]{3})'", books_js)
assert len(CODES) == 66, len(CODES)
BOOK = {c: i for i, c in enumerate(CODES)}

KIND = {  # what a place is, folded into a few kinds the app draws differently
    'settlement': 'town', 'district in settlement': 'town', 'structure': 'town', 'gate': 'town', 'room': 'town',
    'region': 'region', 'people group': 'region', 'field': 'region', 'natural area': 'region', 'garden': 'region',
    'mountain': 'mount', 'mountain range': 'mount', 'hill': 'mount', 'mountain pass': 'mount', 'ridge': 'mount',
    'river': 'water', 'body of water': 'water', 'spring': 'water', 'pool': 'water', 'well': 'water', 'wadi': 'water',
    'canal': 'water', 'fountain': 'water', 'cistern': 'water',
    'island': 'island',
}

places = []
for line in open(os.path.join(geo, 'data', 'ancient.jsonl'), encoding='utf8'):
    r = json.loads(line)
    ids = r.get('identifications') or []
    if not ids or not ids[0].get('resolutions') or not ids[0]['resolutions'][0].get('lonlat'):
        continue  # no proposed location
    lon, lat = map(float, ids[0]['resolutions'][0]['lonlat'].split(','))
    score = ids[0]['score']['time_total']
    sure = 2 if score >= 500 else 1 if score >= 200 else 0  # likely / possible / uncertain
    vs = []
    for v in r.get('verses', []):
        m = re.match(r'([A-Z0-9]{3}) (\d+):(\d+)', v.get('usx', ''))
        if m and m[1] in BOOK:
            vs.append(BOOK[m[1]] * 1000000 + int(m[2]) * 1000 + int(m[3]))
    if not vs:
        continue
    names = r.get('translation_name_counts') or {}
    name = re.sub(r'\s+\d+$', '', r['friendly_id'])
    # the most common English spelling reads better than the catalogue id (e.g. "Bethlehem")
    if names:
        best = max(names, key=names.get)
        if best.replace('-', '').lower().startswith(name.replace('-', '').lower()[:4]):
            name = best
    kind = KIND.get((r.get('types') or ['?'])[0], 'site')
    places.append([name, round(lon, 4), round(lat, 4), kind, sure, sorted(set(vs)), r['id'] + '/' + r['url_slug']])

places.sort(key=lambda p: -len(p[5]))  # most-mentioned first: they win label space
json.dump({
    'credit': 'Places: OpenBible.info Bible Geocoding Data (CC BY 4.0). Map: Natural Earth.',
    'fields': ['name', 'lon', 'lat', 'kind', 'sure', 'verses (book*1e6+chapter*1e3+verse)', 'openbible.info/geo/ancient/<id/slug>'],
    'places': places,
}, open(os.path.join(out, 'data', 'atlas.json'), 'w'), separators=(',', ':'), ensure_ascii=False)

# ---- base map
W, S, E, N = -11, 9, 70, 47  # Spain to India, Ethiopia to the Black Sea
area = box(W, S, E, N)
near = box(29.5, 27.5, 37.8, 35.0)  # the Levant gets finer coastlines


def load(name):
    return json.load(open(os.path.join(ne, name + '.geojson'), encoding='utf8'))['features']


def rings(g, tol):
    """polygon rings as flat integer lists in 1/100 degree"""
    g = g.simplify(tol, preserve_topology=True)
    polys = [g] if g.geom_type == 'Polygon' else list(getattr(g, 'geoms', []))
    res = []
    for p in polys:
        if p.geom_type != 'Polygon' or p.area < tol * tol * 4:
            continue
        for ring in [p.exterior, *p.interiors]:
            res.append([int(round(c * 100)) for xy in ring.coords for c in xy])
    return res


def lines(g, tol):
    g = g.simplify(tol)
    ls = [g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))
    return [[int(round(c * 100)) for xy in l.coords for c in xy] for l in ls if l.geom_type == 'LineString' and len(l.coords) > 1]


land = unary_union([shape(f['geometry']).intersection(area) for f in load('ne_10m_land') if shape(f['geometry']).intersects(area)])
lakes = unary_union([shape(f['geometry']) for f in load('ne_10m_lakes') if shape(f['geometry']).intersects(area) and (f['properties'].get('scalerank', 9) <= 6 or shape(f['geometry']).intersects(near))])
rivers = [shape(f['geometry']).intersection(area) for f in load('ne_10m_rivers_lake_centerlines')
          if shape(f['geometry']).intersects(area) and (f['properties'].get('scalerank', 9) <= 6 or shape(f['geometry']).intersects(near))]
rivers = unary_union(rivers)

# coastlines are drawn as their own lines, so the seam where the detail changes never shows
edge = area.exterior.buffer(0.05)
coast = unary_union([land.boundary, lakes.boundary]).difference(edge)

json.dump({
    'bounds': [W, S, E, N],
    'land': rings(land.difference(near), 0.04) + rings(land.intersection(near), 0.006),
    'coast': lines(coast.difference(near), 0.04) + lines(coast.intersection(near), 0.006),
    'lakes': rings(lakes, 0.01),
    'rivers': lines(rivers.difference(near), 0.04) + lines(rivers.intersection(near), 0.006),
}, open(os.path.join(out, 'data', 'atlas-map.json'), 'w'), separators=(',', ':'))

for f in ('atlas.json', 'atlas-map.json'):
    print(f, os.path.getsize(os.path.join(out, 'data', f)) // 1024, 'KB')
print(len(places), 'places')
