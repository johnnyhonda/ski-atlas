"""The vintage-topo colourway of the atlas landing page (core/tools/landing_relief.py), shared by
tools/home_topo.py (the home page's map) and tools/resort_relief.py (the light-mode backs of the snowfall
cards), so both come out in exactly the same colours.

colour(dem, cs, K, tint_shift_ft=0, shadow=1.0) takes an elevation grid in metres (Web Mercator pixels),
the cell size in metres (a number, or one per row), and K = 2 ** (zoom - 10): the shading was tuned at
zoom 10, the landing page's. It returns an RGB float array of the same shape. tint_shift_ft colours the
terrain as if it were that much lower; shadow scales how deep the shaded slopes go (both from
tools/home_topo.json). Edges wrap in the hillshade, so give it a few cells of margin and crop them off.
"""
import math

import numpy as np
from scipy.ndimage import gaussian_filter

# hypsometric tint, ft -> colour: cream plains, yellows, oranges, red-brown peaks
STOPS = [(3300, (244, 232, 196)), (4500, (240, 224, 176)), (5500, (236, 212, 146)), (6500, (234, 196, 104)),
         (7500, (228, 165, 66)), (8500, (216, 128, 46)), (9500, (196, 98, 36)), (10500, (170, 74, 30)),
         (11500, (140, 54, 24)), (12500, (112, 40, 20)), (14500, (84, 30, 16))]


def hillshade(d, cs, az, alt, zf):
    dzdx = (np.roll(d, -1, 1) - np.roll(d, 1, 1)) / (2 * cs) * zf
    dzdy = (np.roll(d, 1, 0) - np.roll(d, -1, 0)) / (2 * cs) * zf
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    azr, altr = math.radians(360 - az + 90), math.radians(alt)
    return np.clip(np.sin(altr) * np.cos(slope) + np.cos(altr) * np.sin(slope) * np.cos(azr - aspect), 0, 1)


def colour(dem, cs, K, tint_shift_ft=0, shadow=1.0, stretch=None):
    """stretch = (lo_ft, hi_ft, to_lo_ft, to_hi_ft): colour elevations as if lo..hi were to_lo..to_hi, to tint
    by the range a view shows rather than by absolute height (home_topo.py)"""
    def feet(d):
        f = d * 3.28084
        if stretch is None:
            return f
        lo, hi, a, b = stretch
        return a + (f - lo) / (hi - lo) * (b - a)
    cs = np.asarray(cs, dtype=np.float64)
    if cs.ndim == 1:
        cs = cs[:, None]
    dem = np.clip(dem, 1000, 4500)
    # finer cells show steeper slopes, so the detail exaggeration eases off with zoom
    zf = 3.2 * 0.72 ** math.log2(K)
    smooth = gaussian_filter(dem.astype(np.float32), 1.0)
    hs = 0.6 * hillshade(smooth, cs, 315, 35, zf) + 0.25 * hillshade(smooth, cs, 270, 45, zf) + 0.15 * hillshade(smooth, cs, 360, 50, zf)
    broad = gaussian_filter(dem.astype(np.float32), 14 * K)   # broad shadow from the big ranges
    hb = hillshade(broad, cs, 315, 25, 6.0)
    shade = np.clip(0.66 * hs + 0.34 * hb, 0, 1)

    ft = feet(dem) - tint_shift_ft
    ex = np.array([s[0] for s in STOPS], float)
    tint = np.stack([np.interp(ft, ex, [s[1][i] for s in STOPS]) for i in range(3)], -1)

    s = shade[..., None]
    lit = np.clip((s - 0.66) / 0.34, 0, 1)
    dark = np.clip((0.66 - s) / 0.66, 0, 1)
    col = tint * (1 - 0.30 * lit) + np.array([255, 246, 218]) * 0.30 * lit
    col = col * (1 - 0.9 * shadow * dark ** 0.95) + np.array([40, 18, 6]) * 0.9 * shadow * dark ** 0.95
    flat = np.clip((feet(dem) - 4500) / 3000, 0.35, 1)[..., None]
    return tint * (1 - flat) * 0.12 + col * (1 - (1 - flat) * 0.12)
