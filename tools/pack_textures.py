#!/usr/bin/env python3
"""Packs CC0 Poly Haven surfaces: <name>_c.webp = albedo, <name>_n.jpg = normal.xy + height (4:4:4)."""
import sys, os, numpy as np, concurrent.futures as cf
from PIL import Image, ImageFile
ImageFile.MAXBLOCK = 1 << 24
RAW, OUT = sys.argv[1], os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public/assets/tex'); os.makedirs(OUT, exist_ok=True)
S2L = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4); L2S = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - .055)
load = lambda p, s, m='RGB': np.asarray(Image.open(p).convert(m).resize((s, s), Image.LANCZOS)).astype(np.float32) / 255
def save(name, col, nrm, hgt, q=84):
    Image.fromarray((np.clip(L2S(col), 0, 1) * 255 + .5).astype('u1')).save(f'{OUT}/{name}_c.webp', quality=q, method=6)
    p = np.dstack([nrm[..., 0], nrm[..., 1], hgt]); Image.fromarray((np.clip(p, 0, 1) * 255 + .5).astype('u1')).save(f'{OUT}/{name}_n.jpg', quality=88, subsampling=0, optimize=True)
# name: (source, size, target mean linear luminance or None, saturation, tint)
T = dict(
 cedar=('japanese_cedar_bark', 1024, .085, 1.0, (1.06, 1, .92)), cypress=('metasequoia_bark', 1024, .115, .92, (1.04, 1, .95)), bark=('bark_brown_02', 1024, .11, .9, (1, 1, 1)),
 g0=('forest_leaves_03', 1024, .070, .9, (1.1, 1, .86)), g1=('forrest_ground_01', 1024, .095, 1.1, (.92, 1.05, .8)), g2=('leafy_grass', 1024, .105, 1.05, (.85, 1.08, .7)), g3=('forest_ground_04', 1024, .080, 1.0, (1.08, 1, .9)), g4=('gravel_stones', 1024, .21, .5, (1, 1, 1.02)), g5=('mossy_rock', 1024, .12, 1.0, (1, 1, .95)),
 moss=('concrete_moss', 512, .075, 1.0, (.9, 1.05, .8)), plank=('weathered_brown_planks', 1024, .125, .95, (1.05, 1, .93)), wood=('rough_wood', 1024, .12, .9, (1.1, 1, .88)), stone=('mossy_stone_wall', 1024, .13, .9, (1, 1, .95)), block=('japanese_stone_wall', 1024, .20, .7, (1.04, 1, .92)), snow=('snow_03', 512, .80, .3, (1, 1, 1)), roof=('grey_roof_tiles_02', 512, .13, .8, (1, 1, 1)))
def one(n):
    s, z, lum, sat, tint = T[n]; c = S2L(load(f'{RAW}/{s}_diff.jpg', z)); g = c @ np.array([.2126, .7152, .0722], 'f4')
    ao = load(f'{RAW}/{s}_ao.jpg', z, 'L') if os.path.exists(f'{RAW}/{s}_ao.jpg') else np.ones_like(g)
    c = (g[..., None] + (c - g[..., None]) * sat) * np.array(tint, 'f4'); c *= lum / c.mean() * 1.0 / .72; c *= (.55 + .45 * ao)[..., None]
    nr = load(f'{RAW}/{s}_nor.jpg', z); h = load(f'{RAW}/{s}_disp.jpg', z, 'L') if os.path.exists(f'{RAW}/{s}_disp.jpg') else g / g.max(); h = (h - np.percentile(h, 1)) / (np.percentile(h, 99) - np.percentile(h, 1) + 1e-6)
    save(n, c, nr, h); return n
def herring():
    """Platform decking of Shenmu Station: chevron rows of short hardwood slats."""
    z = 1024; src = S2L(load(f'{RAW}/weathered_brown_planks_diff.jpg', 2048)); rs = np.random.default_rng(3); y, x = np.mgrid[0:z, 0:z] / z
    rows, slats = 8, 20; r = np.floor(y * rows); fy = y * rows - r; s = np.where(r % 2 == 0, 1, -1); u = (x + s * (fy - .5) / rows * .85) * slats; k = np.floor(u) % slats; fu = u - np.floor(u)
    edge = np.minimum(np.minimum(fu, 1 - fu) / .11, np.minimum(fy, 1 - fy) / .035); prof = np.clip(edge, 0, 1) ** .6; idv = rs.random((rows, slats)); idx = idv[r.astype(int), k.astype(int)]
    sx = ((idx * 1700 + fy * 210).astype(int)) % 2048; sy = ((idx * 977 % 7 * 260 + 60 + fu * 62).astype(int)) % 2048; col = src[sy, sx]; g = col.mean(-1, keepdims=True); col = g + (col - g) * .95
    col = col / col.mean() * np.array([.150, .112, .080]) * (.62 + .75 * idx[..., None]) * (.10 + .90 * prof[..., None]); h = prof * (.86 + .14 * g[..., 0] / g.max()); gy, gx = np.gradient(h); st = 9; n = np.dstack([-gx * st, gy * st, np.ones_like(h)]); n /= np.linalg.norm(n, axis=-1, keepdims=True); save('herring', col, n * .5 + .5, h, 88); return 'herring'
with cf.ProcessPoolExecutor(2) as ex:
    fs = [ex.submit(one, n) for n in T] + [ex.submit(herring)]; print([f.result() for f in fs])
