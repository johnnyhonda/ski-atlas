"""The home page's topo map: a shaded-relief, hypsometric-tint slice of this region in the vintage-topo
colourway of the atlas landing page (core/tools/landing_relief.py, which this
mirrors), rendered from AWS Terrain Tiles (Terrarium encoding, USGS 3DEP).
Both home tiles show this one image, lined up as a single map (home.css); the supplied tile photos in
logos/ are blended over it in the browser, so swapping a photo needs no re-render.
The region (latitude band = this site's band on the landing page), zoom and output width are in
tools/home_topo.json. Writes img/home-topo.webp (the whole slice, for tiles side by side) and
img/home-topo-tall.webp (a full-resolution crop centred on focus_lon, for tiles stacked on phones).
usage: yarn tool <region> home_topo.py
"""
import json, math, sys, time, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))   # core/tools, which -I leaves off the path
import topo_style
from atlas_site import PUBLIC, TOOLS, CACHE as CACHE_DIR, UA as SITE_UA

ROOT = PUBLIC                  # the region's served files: data/, img/
CFG = json.loads((TOOLS / 'home_topo.json').read_text())
CACHE = CACHE_DIR / 'terrarium'
OUT = ROOT / 'img'
# Each image is tinted by the elevations it shows, not by absolute height: its 2nd to 98th percentile is
# coloured as if it spanned TINT_BAND, so every region runs from pale valleys to dark peaks (Colorado's
# regions, nearly all high country, came out dark brown beside Utah's and Wyoming's). The band sits
# between North Utah's and West Wyoming's own ranges; home_topo.json tint_band overrides it.
# HOME_TOPO_OUT writes the images somewhere else (for trying settings).
import os
TINT_BAND = CFG.get('tint_band', [4800, 10800])
if os.environ.get('HOME_TOPO_OUT'):
    OUT = Path(os.environ['HOME_TOPO_OUT'])
UA = SITE_UA
Z = CFG['zoom']
W_, S_, E_, N_ = CFG['bbox']
K = 2 ** (Z - 10)            # shading was tuned at zoom 10 (the landing page)

lon2x = lambda lon: (lon + 180) / 360 * 2 ** Z * 256
lat2y = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** Z * 256

def tile(x, y):
    p = CACHE / str(Z) / str(x) / f'{y}.png'
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        for i in range(5):
            try:
                url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png'
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                    p.write_bytes(r.read()); break
            except Exception:
                time.sleep(2 * (i + 1))
    a = np.asarray(Image.open(p).convert('RGB'), dtype=np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

px0, px1, py0, py1 = lon2x(W_), lon2x(E_), lat2y(N_), lat2y(S_)
pad = 8 * K
tx0, tx1 = int((px0 - pad) // 256), int((px1 + pad) // 256)
ty0, ty1 = int((py0 - pad) // 256), int((py1 + pad) // 256)
dem = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        dem[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(tx, ty)
c0, c1 = int(px0 - tx0 * 256), int(px1 - tx0 * 256)
r0, r1 = int(py0 - ty0 * 256), int(py1 - ty0 * 256)
dem = np.clip(dem[r0 - pad:r1 + pad, c0 - pad:c1 + pad], 1000, 4500)

# cell size (m) per row, Web Mercator
rows = np.arange(dem.shape[0]) + r0 - pad + ty0 * 256
lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * rows / (2 ** Z * 256)))))
cs = 40075016.686 * np.cos(np.radians(lat)) / (2 ** Z * 256)

# the landing page's colourway (core/tools/topo_style.py, shared with the snowfall cards' light relief).
# optional tuning (home_topo.json): shadow scales how deep the shaded slopes go (1 = as on the landing page)
rng = np.random.default_rng(7)

def render(view):
    # view: the columns of the cropped map (after the margin) this image shows
    seen = dem[pad:-pad, pad + view.start:pad + view.stop] * 3.28084
    lo, hi = np.percentile(seen, [2, 98])
    print(f'  elevations shown: {lo:,.0f}-{hi:,.0f} ft (2nd-98th percentile)')
    col = topo_style.colour(dem, cs, K, 0, CFG.get('shadow', 1.0), (lo, hi, TINT_BAND[0], TINT_BAND[1]))
    return Image.fromarray(np.clip(col[pad:-pad, pad:-pad], 0, 255).astype(np.uint8))

def save(img, name):
    grain = rng.normal(0, 4.0, (img.height, img.width, 1))   # paper grain, added at output size
    img = Image.fromarray(np.clip(np.asarray(img, float) + grain, 0, 255).astype(np.uint8))
    OUT.mkdir(parents=True, exist_ok=True)
    img.save(OUT / name, quality=80, method=6)
    print(f'img/{name}: {img.width}x{img.height}, {(OUT / name).stat().st_size // 1024} KB')

# the map's size without the margin, for the crops
fh, fw = dem.shape[0] - 2 * pad, dem.shape[1] - 2 * pad
print('wide (tiles side by side):')
full = render(range(0, fw))
w = min(CFG['width'], full.width)
save(full.resize((w, round(full.height * w / full.width)), Image.LANCZOS), 'home-topo.webp')
# tall crop: tall_aspect = width / height, centred on focus_lon, at most tall_height px high
tw = min(fw, round(fh * CFG['tall_aspect']))
cx = round(lon2x(CFG['focus_lon']) - px0)
x0 = max(0, min(fw - tw, cx - tw // 2))
print('tall (phones):')
tall = render(range(x0, x0 + tw))
tall = tall.crop((x0, 0, x0 + tw, fh))
h = min(CFG['tall_height'], tall.height)
save(tall.resize((round(tall.width * h / tall.height), h), Image.LANCZOS), 'home-topo-tall.webp')
