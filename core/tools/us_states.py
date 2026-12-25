"""The home page's state outlines: the US Census Bureau's cartographic boundary file of the states
(cb_2023_us_state_20m, 1:20,000,000, public domain), the lower 48 and Alaska, simplified for a page-sized map
and written to home/data/us_states.json as [lon, lat] rings. core/build/home.ts projects them onto the home
reliefs and draws them as the map's clickable states.
usage: yarn tool home us_states.py
"""
import io, json, math, struct, sys, urllib.request, zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))   # core/tools, which -I leaves off the path
from atlas_site import ATLAS_DATA, CACHE, UA  # noqa: E402

URL = 'https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_state_20m.zip'
OUT = ATLAS_DATA / 'us_states.json'
# Not drawn: Hawaii (no skiing) and the territories. The lower 48 with DC, and Alaska for its inset.
SKIP = {'HI', 'PR', 'VI', 'GU', 'AS', 'MP'}
# tolerance in degrees of longitude (scaled by latitude below): about a pixel on a 2,600 px wide lower 48
TOL = 0.02


def fetch():
    p = CACHE / 'census' / 'cb_2023_us_state_20m.zip'
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(urllib.request.Request(URL, headers=UA), timeout=120) as r:
            p.write_bytes(r.read())
    return zipfile.ZipFile(io.BytesIO(p.read_bytes()))


def dbf(b):
    n, hlen, rlen = struct.unpack('<IHH', b[4:12])
    fields, o = [], 32
    while b[o] != 0x0D:
        fields.append((b[o:o + 11].split(b'\0')[0].decode(), b[o + 16])); o += 32
    rows = []
    for i in range(n):
        r, o, row = b[hlen + i * rlen: hlen + (i + 1) * rlen], 1, {}
        for name, ln in fields:
            row[name] = r[o:o + ln].decode('utf-8').strip(); o += ln
        rows.append(row)
    return rows


def shp(b):
    """Polygon records (type 5): each a list of rings of (lon, lat)"""
    out, o = [], 100
    while o < len(b):
        _, ln = struct.unpack('>II', b[o:o + 8])
        rec = b[o + 8: o + 8 + ln * 2]; o += 8 + ln * 2
        if struct.unpack('<i', rec[:4])[0] != 5:
            out.append([]); continue
        nparts, npts = struct.unpack('<ii', rec[36:44])
        parts = list(struct.unpack(f'<{nparts}i', rec[44:44 + 4 * nparts])) + [npts]
        pts = struct.unpack(f'<{2 * npts}d', rec[44 + 4 * nparts: 44 + 4 * nparts + 16 * npts])
        out.append([[(pts[2 * k], pts[2 * k + 1]) for k in range(parts[j], parts[j + 1])] for j in range(nparts)])
    return out


def simplify(ring, tol):
    """Douglas-Peucker on a closed ring, in degrees with longitude scaled by cos(latitude)"""
    c = math.cos(math.radians(sum(p[1] for p in ring) / len(ring)))
    def d(p, a, b):
        ax, ay, bx, by, px, py = a[0] * c, a[1], b[0] * c, b[1], p[0] * c, p[1]
        dx, dy = bx - ax, by - ay
        if dx == dy == 0: return math.hypot(px - ax, py - ay)
        t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        return math.hypot(px - ax - t * dx, py - ay - t * dy)
    keep = [False] * len(ring); keep[0] = keep[-1] = True
    stack = [(0, len(ring) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1: continue
        k, m = max(((k, d(ring[k], ring[i], ring[j])) for k in range(i + 1, j)), key=lambda x: x[1])
        if m > tol:
            keep[k] = True; stack += [(i, k), (k, j)]
    return [p for p, k in zip(ring, keep) if k]


def area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


z = fetch()
names = {n.rsplit('.', 1)[1]: n for n in z.namelist() if n.endswith(('.shp', '.dbf'))}
rows, shapes = dbf(z.read(names['dbf'])), shp(z.read(names['shp']))
states = []
for row, rings in sorted(zip(rows, shapes), key=lambda x: x[0]['NAME']):
    if row['STUSPS'] in SKIP: continue
    out = []
    for ring in rings:
        # Alaska's Aleutians past 180° (positive longitudes) fall outside its inset
        if all(p[0] > 0 for p in ring): continue
        s = simplify(ring, TOL)
        # islands smaller than a few pixels drop out
        if len(s) >= 4 and area(s) > (2 * TOL) ** 2:
            out.append([[round(x, 3), round(y, 3)] for x, y in s])
    states.append({'id': row['STUSPS'], 'name': row['NAME'], 'rings': out})

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    'what': 'State outlines for the home page map: the lower 48 states, DC and Alaska, as [lon, lat] rings (outer rings and holes alike), simplified (Douglas-Peucker, 0.02 degrees) by core/tools/us_states.py',
    'source': f'US Census Bureau, Cartographic Boundary Files, cb_2023_us_state_20m (1:20,000,000), public domain: {URL} (read 2026-12-24)',
    'states': states,
}, separators=(',', ':')) + '\n')
print(f'{OUT}: {len(states)} states, {sum(len(r) for s in states for r in s["rings"])} points, {OUT.stat().st_size // 1024} KB')
