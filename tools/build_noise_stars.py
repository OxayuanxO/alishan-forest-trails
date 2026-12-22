#!/usr/bin/env python3
"""noise.bin: tileable 64^3 RG8 (R Perlin-Worley, G high-frequency Worley). stars.bin: naked-eye stars (d3-celestial / XHIP, BSD-3)."""
import sys, os, json, gzip, numpy as np
from scipy.spatial import cKDTree
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public/assets/world'); N = 64; rng = np.random.default_rng(7)
ax = (np.arange(N) + .5) / N; P = np.stack(np.meshgrid(ax, ax, ax, indexing='ij'), -1).reshape(-1, 3)
def worley(n):
    g = np.stack(np.meshgrid(*[np.arange(n)] * 3, indexing='ij'), -1).reshape(-1, 3); pts = (g + rng.random(g.shape)) / n
    return np.clip(1 - cKDTree(pts, boxsize=1.0).query(P % 1.0)[0] * n / 1.05, 0, 1)
def perlin(n):
    G = rng.normal(size=(n, n, n, 3)); G /= np.linalg.norm(G, axis=-1, keepdims=True); q = P * n; i = np.floor(q).astype(int); f = q - i; u = f ** 3 * (f * (f * 6 - 15) + 10); r = 0
    for c in np.ndindex(2, 2, 2): c = np.array(c); g = G[tuple(((i + c) % n).T)]; r = r + (g * (f - c)).sum(1) * np.prod(np.where(c, u, 1 - u), 1)
    return r
pf = sum(perlin(4 * 2 ** k) * .5 ** k for k in range(4)); pf = np.clip(pf * .75 + .5, 0, 1); w1 = worley(4) * .625 + worley(8) * .25 + worley(16) * .125; R = np.clip((pf - (w1 - 1)) / (1 - (w1 - 1) + 1e-6), 0, 1); R = (R - np.percentile(R, .5)) / (np.percentile(R, 99.5) - np.percentile(R, .5)); Gc = worley(10) * .6 + worley(20) * .4
open(f'{OUT}/noise.bin', 'wb').write(gzip.compress((np.clip(np.stack([R, Gc], -1), 0, 1) * 255).astype('u1').tobytes(), 9, mtime=0))
d = json.load(open(sys.argv[1])); rec = []
for f in d['features']:
    ra, de = f['geometry']['coordinates']; m = float(f['properties']['mag']); bv = f['properties'].get('bv'); bv = float(bv) if bv not in (None, '') else .6
    if m < 5.6: rec.append((np.radians(ra % 360), np.radians(de), m, bv))
a = np.array(rec, '<f4'); open(f'{OUT}/stars.bin', 'wb').write(gzip.compress(a.tobytes(), 9, mtime=0)); print(len(a), R.mean(), Gc.mean())
