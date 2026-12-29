#!/usr/bin/env python3
"""Build the Atlas's 3D terrain: elevation and water, as two lossless WebP images the map draws in WebGL.

  data/terrain-world.webp   Spain to India at about 4 km a pixel
  data/terrain-levant.webp  the Holy Land at about 500 m a pixel

Each pixel: R*256+G = metres above sea level + 500; B = water (255 sea or lake, 150 river, 0 land).
The bounds of each image are in data/terrain.json.

Elevation: Mapzen/AWS Terrain Tiles (terrarium), from SRTM, GMTED2010 and ETOPO1 (public domain
or free to reuse with credit). Water: Natural Earth 1:10m land, lakes and rivers (public domain).

usage: build-terrain.py <natural-earth geojson dir> <tile cache dir> <charis dir>
"""
import io, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image, ImageDraw

ne, cache, out = sys.argv[1:4]
os.makedirs(cache, exist_ok=True)
TILE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'

def tile(z, x, y):
    f = os.path.join(cache, f'{z}-{x}-{y}.png')
    if not os.path.exists(f):
        with urllib.request.urlopen(TILE.format(z=z, x=x, y=y), timeout=60) as r:
            open(f, 'wb').write(r.read())
    a = np.asarray(Image.open(f).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def mx(lon, z): return (lon + 180) / 360 * 2 ** z * 256
def my(lat, z):
    s = math.sin(math.radians(lat))
    return (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * 2 ** z * 256

def dem(bounds, z, w, h):
    W, S, E, N = bounds
    x0, x1 = int(mx(W, z) // 256), int(mx(E, z) // 256)
    y0, y1 = int(my(N, z) // 256), int(my(S, z) // 256)
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            mosaic[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = tile(z, tx, ty)
    lons = W + (np.arange(w) + .5) / w * (E - W)
    lats = N - (np.arange(h) + .5) / h * (N - S)
    px = np.array([mx(l, z) for l in lons]) - x0 * 256
    py = np.array([my(l, z) for l in lats]) - y0 * 256
    # bilinear resample from Mercator tiles to an even lon/lat grid
    X, Y = np.meshgrid(px - .5, py - .5)
    xi, yi = np.clip(np.floor(X).astype(int), 0, mosaic.shape[1] - 2), np.clip(np.floor(Y).astype(int), 0, mosaic.shape[0] - 2)
    fx, fy = np.clip(X - xi, 0, 1), np.clip(Y - yi, 0, 1)
    m = mosaic
    return (m[yi, xi] * (1 - fx) * (1 - fy) + m[yi, xi + 1] * fx * (1 - fy) + m[yi + 1, xi] * (1 - fx) * fy + m[yi + 1, xi + 1] * fx * fy)

def features(name):
    return json.load(open(os.path.join(ne, name + '.geojson'), encoding='utf8'))['features']

def water(bounds, w, h, river_w):
    W, S, E, N = bounds
    img = Image.new('L', (w, h), 255)  # sea, until land is drawn
    d = ImageDraw.Draw(img)
    P = lambda c: ((c[0] - W) / (E - W) * w, (N - c[1]) / (N - S) * h)
    def polys(g):
        return [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
    def hits(g):
        cs = [c for poly in polys(g) for c in poly[0]]
        return cs and min(c[0] for c in cs) < E and max(c[0] for c in cs) > W and min(c[1] for c in cs) < N and max(c[1] for c in cs) > S
    for f in features('ne_10m_land'):
        if not hits(f['geometry']): continue
        for poly in polys(f['geometry']):
            d.polygon([P(c) for c in poly[0]], fill=0)
            for hole in poly[1:]: d.polygon([P(c) for c in hole], fill=255)
    for f in features('ne_10m_rivers_lake_centerlines'):
        g = f['geometry']; ls = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        rank = f['properties'].get('scalerank', 9)
        if rank > (9 if river_w > 1 else 6): continue
        for l in ls: d.line([P(c) for c in l], fill=150, width=river_w)
    lakes = Image.new('I', (w, h), 0); dl = ImageDraw.Draw(lakes)
    for i, f in enumerate(features('ne_10m_lakes')):
        if not hits(f['geometry']): continue
        for poly in polys(f['geometry']):
            d.polygon([P(c) for c in poly[0]], fill=255); dl.polygon([P(c) for c in poly[0]], fill=i + 1)
    return np.asarray(img), np.asarray(lakes)

def build(name, bounds, z, w, h, river_w):
    e = dem(bounds, z, w, h)
    wm, lk = water(bounds, w, h, river_w)
    e = np.where((wm == 255) & (lk == 0), 0, e)  # the sea is flat at 0
    for i in np.unique(lk[lk > 0]):  # each lake is flat at its surface (the Dead Sea at about -430 m)
        m = lk == i; e[m] = np.percentile(e[m], 85)
    e = np.maximum(e, -500)
    v = np.clip(np.round((e + 500) / 2) * 2, 0, 65535).astype(np.uint16)  # 2 m steps pack smaller
    rgb = np.dstack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), wm.astype(np.uint8)])
    f = os.path.join(out, 'data', f'terrain-{name}.webp')
    Image.fromarray(rgb, 'RGB').save(f, lossless=True, quality=100, method=6)
    print(name, w, 'x', h, os.path.getsize(f) // 1024, 'KB', 'max', int(e.max()), 'min', int(e.min()))
    return {'bounds': bounds, 'size': [w, h]}

def dryness(bounds, w, h):
    """0 green to 1 desert: Natural Earth's deserts plus the Levant's own dry lands, softly blurred"""
    from PIL import ImageFilter
    W, S, E, N = bounds
    img = Image.new('L', (w, h), 0); d = ImageDraw.Draw(img)
    P = lambda c: ((c[0] - W) / (E - W) * w, (N - c[1]) / (N - S) * h)
    for f in features('ne_10m_geography_regions_polys'):
        pr = f['properties']
        if (pr.get('FEATURECLA') or pr.get('featurecla')) != 'Desert': continue
        g = f['geometry']; ps = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        for poly in ps:
            if any(W < c[0] < E and S < c[1] < N for c in poly[0]): d.polygon([P(c) for c in poly[0]], fill=255)
    extra = [  # Sinai, the Negev and Arabah, the Judean wilderness, the steppe east of the Jordan, Mesopotamia's south
        [(32.3, 31.0), (34.3, 31.2), (34.6, 30.9), (35.2, 31.0), (35.4, 31.6), (35.3, 31.9), (35.55, 31.9), (35.7, 31.4), (36.1, 31.6),
         (36.4, 32.3), (37.5, 33.2), (40.0, 33.5), (43.0, 32.5), (46.0, 31.0), (48.0, 29.5), (46.0, 27.0), (38.0, 24.0), (35.0, 27.5),
         (33.6, 27.6), (32.4, 29.8)],
        [(25.0, 30.5), (30.5, 30.6), (31.0, 29.0), (32.2, 29.5), (32.6, 27.0), (33.8, 26.0), (34.5, 24.0), (29.0, 20.0), (20.0, 20.0), (20.0, 30.0)],
    ]
    for poly in extra: d.polygon([P(c) for c in poly], fill=255)
    img = img.filter(ImageFilter.GaussianBlur(radius=w / 160))
    # the Nile valley and delta stay green
    g = Image.new('L', (w, h), 0); dg = ImageDraw.Draw(g)
    for f in features('ne_10m_rivers_lake_centerlines'):
        if f['properties'].get('name') != 'Nile': continue
        gg = f['geometry']; ls = [gg['coordinates']] if gg['type'] == 'LineString' else gg['coordinates']
        for l in ls: dg.line([P(c) for c in l], fill=255, width=3)
    dg.polygon([P(c) for c in [(29.9, 31.3), (32.4, 31.3), (31.4, 30.0), (31.1, 30.0)]], fill=255)
    g = g.filter(ImageFilter.GaussianBlur(radius=2))
    a = np.clip(np.asarray(img).astype(np.int16) - np.asarray(g).astype(np.int16) * 2, 0, 255).astype(np.uint8)
    f = os.path.join(out, 'data', 'terrain-dry.webp')
    Image.fromarray(a, 'L').convert('RGB').save(f, lossless=True, method=6)
    print('dry', os.path.getsize(f) // 1024, 'KB')

meta = {
    'credit': 'Elevation: Mapzen Terrain Tiles (SRTM, GMTED2010, ETOPO1). Water: Natural Earth.',
    'world': build('world', [-11, 9, 70, 47], 6, 2048, 1024, 1),
    'levant': build('levant', [29.5, 27.5, 38.5, 37.0], 9, 1800, 1900, 2),
}
dryness(meta['world']['bounds'], 1024, 512)
json.dump(meta, open(os.path.join(out, 'data', 'terrain.json'), 'w'))
