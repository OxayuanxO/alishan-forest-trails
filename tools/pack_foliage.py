#!/usr/bin/env python3
"""Packs baked cells into a 4x4 foliage atlas (tight-cropped, edge-dilated)."""
import sys, os, json, numpy as np, OpenEXR
from PIL import Image, ImageFile; ImageFile.MAXBLOCK = 1 << 24
from scipy import ndimage as ndi
IN, OUT = sys.argv[1], os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public/assets/tex')
CELLS = 'cedarA cedarB cypressA cypressB broadA broadB maple fernA fernB nettle1 nettle2 celandine weed grass shrub periwinkle'.split()
GAIN = dict(nettle1=(1.0, 1.15, .9, .055), nettle2=(1.0, 1.15, .9, .055), celandine=(1, 1, 1, .07), weed=(1, 1, 1, .06), grass=(1, 1, .9, .07), shrub=(1, 1, 1, .07), periwinkle=(1, 1, 1, .07))
Z = 512; C = np.zeros((4 * Z, 4 * Z, 4), 'u1'); P = np.zeros((4 * Z, 4 * Z, 3), 'u1'); meta = {}
rd = lambda n: OpenEXR.File(n).channels()['RGBA'].pixels.astype(np.float32)
for i, n in enumerate(CELLS):
    a, nr, ao = (rd(f'{IN}/{n}_{m}.exr') for m in ('albedo', 'normal', 'ao')); al = a[..., 3].copy(); un = lambda t: t[..., :3] / np.maximum(t[..., 3:], 1e-4)
    col, nn, oc = un(a), un(nr), un(ao)[..., 0]
    if n in GAIN:
        al *= np.clip((col.max(-1) - .004) / .006, 0, 1); m = al > .5; g = np.array(GAIN[n][:3]); L = (col[m] @ np.array([.21, .71, .07])).mean(); col = col * g * GAIN[n][3] / L
    ys, xs = np.where(al > .3); y0, y1, x0, x1 = max(ys.min() - 3, 0), min(ys.max() + 4, 1024), max(xs.min() - 3, 0), min(xs.max() + 4, 1024)
    idx = ndi.distance_transform_edt(al < .5, return_distances=False, return_indices=True); col, nn, oc = col[tuple(idx)], nn[tuple(idx)], oc[tuple(idx)]
    f = lambda t: np.asarray(Image.fromarray(t[y0:y1, x0:x1].astype(np.float32)).resize((Z - 8, Z - 8), Image.LANCZOS)); px = lambda t, k=1: np.pad(np.clip(t, 0, 1), 4, mode='constant' if k == 0 else 'edge')
    r, c = divmod(i, 4); s = np.s_[r * Z:(r + 1) * Z, c * Z:(c + 1) * Z]; srgb = lambda x: np.where(x < .0031308, x * 12.92, 1.055 * np.clip(x, 1e-8, None) ** (1 / 2.4) - .055)
    for k in range(3): C[s + (k,)] = np.round(px(srgb(f(col[..., k]))) * 255)
    C[s + (3,)] = np.round(px(f(al), 0) * 255); P[s + (0,)] = px(f(nn[..., 0])) * 255; P[s + (1,)] = px(f(nn[..., 1])) * 255; P[s + (2,)] = px(f(oc)) * 255
    meta[n] = dict(i=i, w=round((x1 - x0) / 1024, 3), h=round((y1 - y0) / 1024, 3), cov=round(float((al[y0:y1, x0:x1] > .5).mean()), 2), lum=round(float((col[al > .5] @ np.array([.21, .71, .07])).mean()), 3))
Image.fromarray(C).save(f'{OUT}/foliage_c.webp', quality=86, method=6, alpha_quality=90, exact=True); Image.fromarray(P).save(f'{OUT}/foliage_n.jpg', quality=88, subsampling=0, optimize=True); print(json.dumps(meta))
if len(sys.argv) > 2: b = np.full(C.shape[:2] + (3,), 60, float); A = C[..., 3:] / 255; Image.fromarray((C[..., :3] * A + b * (1 - A)).astype('u1')).resize((1024, 1024)).save(sys.argv[2])
