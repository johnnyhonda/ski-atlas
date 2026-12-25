"""The landing page's map: a shaded-relief, hypsometric-tint picture of the atlas's place in a vintage-topo
colourway (cream plains through yellow and orange to red-brown peaks), rendered from AWS Terrain Tiles
(Terrarium encoding, USGS 3DEP). The box, output file and width come from the atlas config
(landing.relief); the region tiles and dots are placed on it at build time (core/build/landing.ts).
The tint stops and the 1000–4500 m clip were tuned for Colorado; another state may want its own.
The relief's zoom, floorM and relief settings (core/config.ts Relief) let it draw a whole country too.
usage: yarn tool <atlas> landing_relief.py      (e.g. yarn tool colorado landing_relief.py)
       yarn tool home landing_relief.py [state]  the home page's map, or one of its insets (home.insets: AK)
"""
import json, math, sys, time, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, label

sys.path.insert(0, str(Path(__file__).resolve().parent))   # core/tools, which -I leaves off the path
from atlas_site import ATLAS, PUBLIC, CACHE as CACHE_DIR, UA  # noqa: E402

RELIEF = ATLAS['landing']['relief']
if len(sys.argv) > 1:
    ins = ATLAS['landing'].get('insets') or ([ATLAS['landing']['inset']] if ATLAS['landing'].get('inset') else [])
    RELIEF = next(i['relief'] for i in ins if i.get('state', i.get('region')) == sys.argv[1])
OUT_FILE = PUBLIC / RELIEF['image']
CACHE = CACHE_DIR / 'terrarium'
Z = RELIEF.get('zoom', 10)
FLOOR = RELIEF.get('floorM', 1000)
EXAG = RELIEF.get('relief', 1)
W_, S_, E_, N_ = (float(v) for v in RELIEF['bounds'])

lon2x = lambda lon: (lon + 180) / 360 * 2 ** Z * 256
lat2y = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** Z * 256

def tile(x, y):
    p = CACHE / str(Z) / str(x) / f'{y}.png'
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        for i in range(5):
            try:
                with urllib.request.urlopen(urllib.request.Request(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', headers=UA), timeout=60) as r:
                    p.write_bytes(r.read()); break
            except Exception:
                time.sleep(2 * (i + 1))
    a = np.asarray(Image.open(p).convert('RGB'), dtype=np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

px0, px1, py0, py1 = lon2x(W_), lon2x(E_), lat2y(N_), lat2y(S_)
tx0, tx1, ty0, ty1 = int(px0 // 256), int(px1 // 256), int(py0 // 256), int(py1 // 256)
dem = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        dem[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(tx, ty)
    print('row', ty, flush=True)
# crop to the state, with a 6 px pad for the shading kernel
c0, c1 = int(px0 - tx0 * 256), int(px1 - tx0 * 256)
r0, r1 = int(py0 - ty0 * 256), int(py1 - ty0 * 256)
pad = 6
dem = dem[r0 - pad:r1 + pad, c0 - pad:c1 + pad]
sea = dem <= 0
dem = np.clip(dem, FLOOR, 4500)

# cell size (m) per row, Web Mercator
rows = np.arange(dem.shape[0]) + r0 - pad + ty0 * 256
lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * rows / (2 ** Z * 256)))))
cs = 40075016.686 * np.cos(np.radians(lat)) / (2 ** Z * 256)

def hillshade(d, az, alt, zf):
    dzdx = (np.roll(d, -1, 1) - np.roll(d, 1, 1)) / (2 * cs[:, None]) * zf
    dzdy = (np.roll(d, 1, 0) - np.roll(d, -1, 0)) / (2 * cs[:, None]) * zf
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    azr, altr = math.radians(360 - az + 90), math.radians(alt)
    hs = np.sin(altr) * np.cos(slope) + np.cos(altr) * np.sin(slope) * np.cos(azr - aspect)
    return np.clip(hs, 0, 1)

smooth = gaussian_filter(dem.astype(np.float32), 1.0)
hs = 0.6 * hillshade(smooth, 315, 35, 3.2 * EXAG) + 0.25 * hillshade(smooth, 270, 45, 3.2 * EXAG) + 0.15 * hillshade(smooth, 360, 50, 3.2 * EXAG)
# broad shadow from the big ranges, as in raised-relief prints
broad = gaussian_filter(dem.astype(np.float32), 14)
hb = hillshade(broad, 315, 25, 6.0 * EXAG)
shade = np.clip(0.66 * hs + 0.34 * hb, 0, 1)

# hypsometric tint, ft -> colour: cream plains, yellows, oranges, red-brown peaks
stops = [(3300, (244, 232, 196)), (4500, (240, 224, 176)), (5500, (236, 212, 146)), (6500, (234, 196, 104)),
         (7500, (228, 165, 66)), (8500, (216, 128, 46)), (9500, (196, 98, 36)), (10500, (170, 74, 30)),
         (11500, (140, 54, 24)), (12500, (112, 40, 20)), (14500, (84, 30, 16))]
ft = dem * 3.28084
ex = np.array([s[0] for s in stops], float)
tint = np.stack([np.interp(ft, ex, [s[1][i] for s in stops]) for i in range(3)], -1)

# light: lift lit faces toward warm cream, darken shadow faces toward deep brown
s = shade[..., None]
lit = np.clip((s - 0.66) / 0.34, 0, 1)
dark = np.clip((0.66 - s) / 0.66, 0, 1)
col = tint * (1 - 0.30 * lit) + np.array([255, 246, 218]) * 0.30 * lit
col = col * (1 - 0.9 * dark ** 0.95) + np.array([40, 18, 6]) * 0.9 * dark ** 0.95
# flat plains keep less contrast
flat = np.clip((ft - 4500) / 3000, 0.35, 1)[..., None]
col = tint * (1 - flat) * 0.12 + col * (1 - (1 - flat) * 0.12)
if FLOOR <= 0:
    # the sea, when the lowlands are drawn: a flat, paler paper. Only below-sea-level ground reaching the
    # picture's edge counts, so a deep lake's floor (Lake Superior's) isn't painted as a patch of sea
    lab, _ = label(sea)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    col[np.isin(lab, edge[edge > 0])] = (226, 222, 200)
col = col[pad:-pad, pad:-pad]
img = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))

# paper grain
rng = np.random.default_rng(7)
grain = rng.normal(0, 4.5, (img.height, img.width, 1))
img = Image.fromarray(np.clip(np.asarray(img, float) + grain, 0, 255).astype(np.uint8))

W = RELIEF['width']
H = round(img.height * W / img.width)
img = img.resize((W, H), Image.LANCZOS)
OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
img.save(OUT_FILE, quality=86, method=6)
print(f"{OUT_FILE.relative_to(PUBLIC)}: {W}x{H}")
if H != RELIEF['height']:
    print(f"landing.relief.height in atlas.config.ts says {RELIEF['height']}: set it to {H}")
