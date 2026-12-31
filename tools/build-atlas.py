#!/usr/bin/env python3
"""Build the Atlas's data: data/atlas.json with places, journeys and eras.

  places    name, location, kind, what it is, whether its location is debated, a one-line fact,
            and every verse that names it
  journeys  routes of people in the Bible, from tools/atlas-journeys.json
  eras      the tribes, kingdoms and empires, from tools/atlas-eras.json; the tribes are worked
            out from the towns Joshua 13-19 assigns to each tribe

Sources (free to reuse):
  OpenBible.info Bible Geocoding Data, CC BY 4.0
    git clone https://github.com/openbibleinfo/Bible-Geocoding-Data
  Natural Earth 1:10m land (for coastlines of the eras), public domain
  tools/atlas-facts.json, atlas-journeys.json and atlas-eras.json, written for Charis

usage: build-atlas.py <Bible-Geocoding-Data dir> <natural-earth geojson dir> <charis dir>
"""
import json, os, re, sys
from shapely.geometry import shape, box, Polygon, MultiPoint, Point
from shapely.ops import unary_union, voronoi_diagram

geo, ne, out = sys.argv[1:4]
tools = os.path.dirname(os.path.abspath(__file__))
FACTS = json.load(open(os.path.join(tools, 'atlas-facts.json'), encoding='utf8'))

books_js = open(os.path.join(out, 'books.js'), encoding='utf8').read()
CODES = re.findall(r"\['[^']+','[^']+','([A-Z0-9]{3})'", books_js)
assert len(CODES) == 66, len(CODES)
BOOK = {c: i for i, c in enumerate(CODES)}

def ref(s):  # "GEN 12:6" -> book*1e6 + chapter*1e3 + verse
    m = re.match(r'([1-3A-Z]{3}) (\d+):(\d+)$', s)
    return BOOK[m[1]] * 1000000 + int(m[2]) * 1000 + int(m[3])

KIND = {  # how the map draws it
    'settlement': 'town', 'district in settlement': 'town', 'structure': 'town', 'gate': 'town', 'room': 'town', 'altar': 'town',
    'region': 'region', 'people group': 'region', 'field': 'region', 'natural area': 'region', 'garden': 'region',
    'mountain': 'mount', 'mountain range': 'mount', 'hill': 'mount', 'mountain pass': 'mount', 'ridge': 'mount',
    'river': 'water', 'body of water': 'water', 'spring': 'water', 'pool': 'water', 'well': 'water', 'wadi': 'water',
    'canal': 'water', 'fountain': 'water', 'cistern': 'water', 'island': 'island',
}

def type_label(t, name):
    n = name.lower()
    if 'wilderness' in n or 'desert' in n: return 'Desert / Wilderness'
    if t in ('settlement',): return 'City / Town'
    if t == 'district in settlement': return 'Part of a city'
    if t in ('structure', 'gate', 'room', 'altar', 'tree'): return 'Landmark'
    if t in ('river', 'canal'): return 'River'
    if t == 'wadi': return 'Valley / Stream'
    if t == 'body of water': return 'Sea / Lake'
    if t in ('spring', 'well', 'pool', 'fountain', 'cistern'): return 'Spring / Well'
    if t in ('mountain', 'mountain range', 'hill', 'mountain pass', 'ridge'): return 'Mountain / Hill'
    if t == 'valley' or n.startswith('valley'): return 'Valley'
    if t == 'island': return 'Island'
    if t == 'road': return 'Road'
    if t in ('field', 'garden'): return 'Field / Garden'
    if t == 'campsite': return 'Camp in the wilderness'
    if t == 'people group' or re.search(r'(ites|ans)$', n): return 'People / Nation'
    if t in ('region', 'natural area'): return 'Land / Region'
    return 'Place'

places, raw = [], {}
for line in open(os.path.join(geo, 'data', 'ancient.jsonl'), encoding='utf8'):
    r = json.loads(line)
    ids = r.get('identifications') or []
    if not ids or not ids[0].get('resolutions') or not ids[0]['resolutions'][0].get('lonlat'):
        continue
    lon, lat = map(float, ids[0]['resolutions'][0]['lonlat'].split(','))
    top = ids[0]['score']['time_total']
    sure = 2 if top >= 500 else 1 if top >= 200 else 0
    proposals = sum(1 for i in ids if i['score']['time_total'] >= 100)
    status = 0 if top >= 700 and proposals <= 1 else 2 if proposals >= 2 else 1 if top >= 300 else 3  # agreed, probable, debated, uncertain
    vs = sorted({ref(m[0]) for v in r.get('verses', []) for m in [re.findall(r'[1-3A-Z]{3} \d+:\d+', v.get('usx', ''))] if m and m[0][:3] in BOOK})
    if not vs:
        continue
    names = r.get('translation_name_counts') or {}
    name = re.sub(r'\s+\d+$', '', r['friendly_id'])
    if names:
        best = max(names, key=names.get)
        if best.replace('-', '').lower().startswith(name.replace('-', '').lower()[:4]):
            name = best
    t = (r.get('types') or ['?'])[0]
    modern = re.sub(r'<[^>]+>', '', ids[0].get('description', '')).strip()
    fact = FACTS.get(name) or FACTS.get(r['friendly_id']) or ''
    if not fact and modern and modern.lower() != name.lower() and len(modern) < 80 and top >= 100:
        fact = f'Usually identified with {modern}.' if status in (0, 1) else f'One proposed site is {modern}.'
    places.append([name, round(lon, 4), round(lat, 4), KIND.get(t, 'site'), sure, vs, r['url_slug'], type_label(t, name), status,
                   proposals, fact, modern])
    raw[r['url_slug']] = r

# Where an agreed place is today: the modern town it lies in or near, or the country, from Natural Earth.
COUNTRY = [(shape(f['geometry']), f['properties']['NAME']) for f in
           json.load(open(os.path.join(ne, 'ne_10m_admin_0_countries.geojson'), encoding='utf8'))['features']]
TOWNS = [(f['properties']['longitude'], f['properties']['latitude'], f['properties']['nameascii'] or f['properties']['name'], f['properties']['pop_max'])
         for f in json.load(open(os.path.join(ne, 'ne_10m_populated_places_simple.geojson'), encoding='utf8'))['features']]
# Modern towns beside well-known sites that Natural Earth's list leaves out, and the English names of a few it has.
TOWNS += [(35.2023, 31.7054, 'Bethlehem', 0), (35.4444, 31.8611, 'Jericho', 0), (35.2544, 32.2211, 'Nablus', 0), (35.5312, 32.7922, 'Tiberias', 0),
          (35.0818, 32.9281, 'Acre', 0), (27.3697, 37.9508, 'Selçuk', 0), (22.9300, 37.9386, 'Corinth', 0), (35.4956, 32.9646, 'Safed', 0),
          (34.8917, 32.5000, 'Caesarea', 0), (35.6947, 33.2483, 'Banias', 0), (35.3017, 32.7019, 'Nazareth', 0), (34.7818, 31.2518, 'Beersheba', 0),
          (32.4064, 34.7553, 'Paphos', 0), (33.9417, 35.1250, 'Famagusta', 0), (26.5500, 37.3100, 'Skala', 0), (35.6400, 34.1200, 'Byblos', 0),
          (35.1939, 33.2705, 'Tyre', 0), (35.2611, 31.7717, 'Al-Eizariya', 0), (22.9444, 40.6401, 'Thessaloniki', 0), (22.2025, 40.5236, 'Veria', 0)]
TOWN_EN = {'Al Khalil': 'Hebron', 'Saida': 'Sidon', 'Sour': 'Tyre', 'Tel Aviv-Yafo': 'Tel Aviv', 'Siracusa': 'Syracuse', 'Beer Sheva': 'Beersheba'}
RENAME = {'N. Cyprus': 'Cyprus', 'Bosnia and Herz.': 'Bosnia and Herzegovina'}
def country(lon, lat):
    pt = Point(lon, lat)
    c = next((n for g, n in COUNTRY if g.contains(pt)), None)
    if not c:  # on the shore, just outside the coastline: the nearest country
        g, c = min(COUNTRY, key=lambda x: x[0].distance(pt))
        if g.distance(pt) > .15: c = None
    if c == 'Palestine': return 'Gaza Strip' if lon < 34.6 else 'West Bank'
    if c == 'Israel' and lon > 35.62 and 32.6 < lat < 33.35: return 'Golan Heights'
    return RENAME.get(c, c)
def km(a, b, c, d):
    import math
    return math.hypot((c - a) * 111 * math.cos(math.radians(b)), (d - b) * 111)
PROPER = re.compile(r'^(?!another name|within|in |about|along|near|the region|around|probably|possibly)[A-Z0-9\u2019\']')
def today(p):
    name, lon, lat, kind, modern = p[0], p[1], p[2], p[3], p[11]
    if name == 'Jerusalem' or km(lon, lat, 35.2316, 31.7767) < 1.6: return 'Jerusalem'
    c = country(lon, lat)
    if kind == 'water':
        label = modern if modern and PROPER.match(modern) and len(modern) < 40 else None
        return ', '.join(x for x in (label, c) if x) or None
    if kind == 'region' or not c: return c
    d, town = min([(km(lon, lat, x, y), TOWN_EN.get(n, n)) for x, y, n, pop in TOWNS if abs(x - lon) < .5 and abs(y - lat) < .5] or [(99, None)])
    if town and d < 6: return f'{town}, {c}'
    if town and d < 15: return f'Near {town}, {c}'
    return c
for p in places:
    p[11] = today(p) if p[8] == 0 else None

places.sort(key=lambda p: -len(p[5]))  # most-mentioned first: they win label space
by_name, by_slug = {}, {}
for i, p in enumerate(places):
    by_name.setdefault(p[0], i); by_slug[p[6]] = i

# ---- journeys
def stop_index(s):
    slug = re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')
    i = by_slug.get(s[5:]) if s.startswith('slug:') else next((by_slug.get(x) if x in by_slug else by_name.get(x) for x in (s, slug, slug + '-1') if x in by_name or x in by_slug), None)
    if i is None:
        sys.exit(f'journey stop not found: {s}')
    return i

journeys = []
for j in json.load(open(os.path.join(tools, 'atlas-journeys.json'), encoding='utf8')):
    stops = []
    for s in j['stops']:
        if isinstance(s, dict):
            stops.append([round(s['via'][0], 3), round(s['via'][1], 3)])  # a point the route passes, no stop
        else:
            stops.append([stop_index(s[0]), ref(s[1])])
    journeys.append({'id': j['id'], 'title': j['title'], 'who': j['who'], 'when': j['when'], 'route': j.get('route'),
                     'chapters': [[BOOK[b], c1, c2] for b, c1, c2 in j['chapters']], 'stops': stops})

# ---- eras
W, S, E, N = -11, 9, 70, 47
area = box(W, S, E, N)
land = unary_union([shape(f['geometry']).intersection(area)
                    for f in json.load(open(os.path.join(ne, 'ne_10m_land.geojson'), encoding='utf8'))['features']
                    if shape(f['geometry']).intersects(area)]).buffer(0)

# the tribes: every town Joshua lists in a tribe's allotment is that tribe's; the land between is shared by nearest town
ALLOT = [('Reuben', 'JOS 13:15', 'JOS 13:23', 'east'), ('Gad', 'JOS 13:24', 'JOS 13:28', 'east'), ('Manasseh (east)', 'JOS 13:29', 'JOS 13:31', 'east'),
         ('Simeon', 'JOS 19:1', 'JOS 19:9', 'west'), ('Dan', 'JOS 19:40', 'JOS 19:48', 'west'),  # their towns also appear in Judah's list (Josh 19:1, 15:33)
         ('Ephraim', 'JOS 16:1', 'JOS 16:10', 'west'), ('Manasseh', 'JOS 17:1', 'JOS 17:13', 'west'),
         ('Benjamin', 'JOS 18:11', 'JOS 18:28', 'west'), ('Zebulun', 'JOS 19:10', 'JOS 19:16', 'west'),
         ('Issachar', 'JOS 19:17', 'JOS 19:23', 'west'), ('Asher', 'JOS 19:24', 'JOS 19:31', 'west'), ('Naphtali', 'JOS 19:32', 'JOS 19:39', 'west'),
         ('Judah', 'JOS 15:1', 'JOS 15:63', 'west')]
JORDAN = [(35.65, 33.35), (35.6, 33.05), (35.55, 32.88), (35.52, 32.75), (35.57, 32.62), (35.55, 32.3), (35.52, 31.9), (35.5, 31.76), (35.5, 31.5), (35.48, 31.1), (35.4, 30.9)]
WEST = Polygon([(35.65, 33.35), (35.45, 33.58), (34.6, 33.58), (33.8, 31.2), (34.4, 30.6), (35.1, 30.55)] + JORDAN[::-1])
EAST = Polygon(JORDAN + [(35.75, 31.45), (36.15, 31.45), (36.2, 31.9), (36.3, 32.5), (36.45, 32.95), (36.0, 33.35)])
frames = {'west': WEST.buffer(0).intersection(land), 'east': EAST.buffer(0).intersection(land)}
TOWNY = {'town', 'site', 'water', 'mount'}
tribe_pts = {}
for tribe, a, b, side in ALLOT:
    lo, hi = ref(a), ref(b)
    for i, p in enumerate(places):
        if p[3] not in TOWNY or len(p[5]) > 400: continue  # skip Jerusalem-sized names that span tribes
        if any(lo <= v <= hi for v in p[5]) and frames[side].buffer(0.05).contains(Point(p[1], p[2])):
            tribe_pts.setdefault(side, {}).setdefault((p[1], p[2]), tribe)
tribes = {}
for side, pts in tribe_pts.items():
    cells = voronoi_diagram(MultiPoint(list(pts)), envelope=frames[side].envelope.buffer(1))
    for cell in cells.geoms:
        owner = next((t for xy, t in pts.items() if cell.contains(Point(xy))), None)
        if owner:
            tribes.setdefault(owner, []).append(cell.intersection(frames[side]))
# east of the Jordan, Joshua 13 runs south to north: Reuben from the Arnon, Gad through Gilead, half Manasseh in Bashan
east = frames['east']
for t, (lo, hi) in {'Reuben': (30, 31.83), 'Gad': (31.83, 32.6), 'Manasseh (east)': (32.6, 34)}.items():
    tribes[t] = [east.intersection(box(34, lo, 38, hi))]
def tidy(t, g):
    g = unary_union(g).buffer(0.02).buffer(-0.02)
    parts = [g] if g.geom_type == 'Polygon' else list(g.geoms)
    big = max(p.area for p in parts)
    return unary_union([p for p in parts if p.area >= big * (0.05 if t == 'Dan' else 0.2)])  # Dan keeps its northern city
tribes = {t: tidy(t, g) for t, g in tribes.items()}

def rings(g, tol):
    g = g.simplify(tol, preserve_topology=True)
    polys = [g] if g.geom_type == 'Polygon' else [x for x in getattr(g, 'geoms', []) if x.geom_type == 'Polygon']
    res = []
    for p in polys:
        if p.area < tol * tol * 6: continue
        res.append([[int(round(c * 100)) for xy in ring.coords for c in xy] for ring in [p.exterior, *p.interiors]])
    return res

def label_at(g):
    big = max(([g] if g.geom_type == 'Polygon' else list(g.geoms)), key=lambda x: x.area)
    pt = big.representative_point()
    return [round(pt.x, 3), round(pt.y, 3)]

eras = []
spec = json.load(open(os.path.join(tools, 'atlas-eras.json'), encoding='utf8'))
for era in spec['eras']:
    regions, taken = [], Polygon()
    items = ([{'name': t, 'tone': i, 'geom': tribes[t]} for i, t in enumerate(['Asher', 'Naphtali', 'Zebulun', 'Issachar', 'Manasseh', 'Ephraim', 'Dan', 'Benjamin',
                                                                            'Judah', 'Simeon', 'Reuben', 'Gad', 'Manasseh (east)']) if t in tribes]
             if era['regions'] == 'tribes' else era['regions'])
    for r in items:
        g = r.get('geom') or (unary_union([tribes[t] for t in r['from'] if t in tribes]) if 'from' in r else Polygon(r['poly']).buffer(0).intersection(land))
        g = g.difference(taken).buffer(0)
        if g.is_empty: continue
        taken = taken.union(g)
        prev = next((x for x in regions if x['name'] == r['name']), None)
        tol = 0.004 if era['id'] in ('tribes', 'united', 'divided', 'jesus') else 0.02
        if prev:
            prev['rings'] += rings(g, tol)
        else:
            regions.append({'name': r['name'], 'tone': r['tone'] % 12, 'rings': rings(g, tol), 'at': label_at(g)})
    eras.append({'id': era['id'], 'title': era['title'], 'date': era['date'], 'about': era['about'],
                 'chapters': [[BOOK[b], c1, c2] for b, c1, c2 in era['chapters']], 'regions': regions, 'fit': era.get('fit')})

json.dump({
    'credit': 'Places: OpenBible.info Bible Geocoding Data (CC BY 4.0). Borders: approximate, drawn for Charis. Coasts: Natural Earth.',
    'fields': ['name', 'lon', 'lat', 'kind', 'sure', 'verses (book*1e6+chapter*1e3+verse)', 'slug', 'type', 'status 0 agreed 1 probable 2 debated 3 uncertain',
               'proposed sites', 'fact', 'today (agreed places)'],
    'places': places, 'journeys': journeys, 'eras': eras,
}, open(os.path.join(out, 'data', 'atlas.json'), 'w'), separators=(',', ':'), ensure_ascii=False)

print(os.path.getsize(os.path.join(out, 'data', 'atlas.json')) // 1024, 'KB,', len(places), 'places,', sum(1 for p in places if p[10]), 'with facts,',
      len(journeys), 'journeys,', len(eras), 'eras')
print('tribes:', {t: round(g.area, 3) for t, g in tribes.items()})
