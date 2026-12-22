#!/usr/bin/env python3
"""Offline world builder for the Alishan Giant Tree Trail simulator.

Real inputs
  * tools/data/osm_alishan.json : OpenStreetMap extract (trail network, railway, stream, buildings,
    and the 36 numbered giant red cypresses with surveyed diameter / height).
  * Terrarium elevation tiles (AWS open data, Tilezen/Mapzen) for near and far terrain.

Outputs (public/assets/world)
  world.json   paths, rails, stream, giants, polygons, POIs (metres, origin = Shenmu Station, y=0 = 2138 m)
  near.bin     uint16 height grid 769x769 @1 m        far.bin  uint16 height grid 512x512 (~24 km)
  mask.png     R path wear  G ground-cover density  B canopy openness  A gravel/stone
  trees.bin    8 bytes per tree
"""
import concurrent.futures as cf, gzip, io, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image
from scipy import ndimage as ndi, sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree
from scipy.interpolate import RBFInterpolator

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = f'{ROOT}/public/assets/world'; CACHE = os.environ.get('DEM_CACHE', f'{ROOT}/.cache/dem')
os.makedirs(OUT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
LAT0, LON0, EL0 = 23.5187352, 120.807946, 2138.0
MX = math.cos(math.radians(LAT0)) * 111319.49; MZ = 110766.0
N, X0, Z0 = 769, -369.0, -284.0
rng = np.random.default_rng(2138)

# ------------------------------------------------------------------ DEM
def dem_sampler(z, la0, lo0, la1, lo1):
    n = 2 ** z
    tx = lambda lo: (np.asarray(lo) + 180) / 360 * n
    ty = lambda la: (1 - np.arcsinh(np.tan(np.radians(la))) / math.pi) / 2 * n
    xs = range(int(tx(lo0)), int(tx(lo1)) + 1); ys = range(int(ty(la1)), int(ty(la0)) + 1)
    H = np.zeros((256 * len(ys), 256 * len(xs)))
    def tile(a):
        x, y = a; p = f'{CACHE}/{z}_{x}_{y}.png'
        if not os.path.exists(p):
            open(p, 'wb').write(urllib.request.urlopen(
                f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', timeout=40).read())
        i = np.asarray(Image.open(p).convert('RGB')).astype(float)
        return a, i[..., 0] * 256 + i[..., 1] + i[..., 2] / 256 - 32768
    with cf.ThreadPoolExecutor(12) as ex:
        for (x, y), h in ex.map(tile, [(x, y) for x in xs for y in ys]):
            H[(y - ys[0]) * 256:(y - ys[0] + 1) * 256, (x - xs[0]) * 256:(x - xs[0] + 1) * 256] = h
    def f(la, lo):
        return ndi.map_coordinates(H, [(ty(la) - ys[0]) * 256 - .5, (tx(lo) - xs[0]) * 256 - .5], order=1, mode='nearest')
    return f
def to_ll(x, z): return LAT0 - np.asarray(z) / MZ, LON0 + np.asarray(x) / MX

gx = X0 + np.arange(N); gz = Z0 + np.arange(N); GX, GZ = np.meshgrid(gx, gz)
la, lo = to_ll(GX, GZ)
f15 = dem_sampler(15, la.min() - .001, lo.min() - .001, la.max() + .001, lo.max() + .001)
raw = f15(la, lo) - EL0
H = ndi.gaussian_filter(raw, 9.0) - 12.0          # source is a surface model: remove mean canopy height

def samp(A, x, z, order=1):
    if np.ndim(x) == 0:
        return float(ndi.map_coordinates(A, [[z - Z0], [x - X0]], order=order, mode='nearest')[0])
    return ndi.map_coordinates(A, [np.asarray(z) - Z0, np.asarray(x) - X0], order=order, mode='nearest')

# Known control heights (station 2138 m on the sign; suspension-bridge tree sign 2182 m; school 2190-2195 m)
CTRL = [(-56,-30,0),(-20,-10,0),(0,1,0),(-93,-42,-.2),(12,9,0),(-75,-37,0),(6,-12,-1.5),(-25,-28,-1.2),(-45,-42,-1),(28,-14,-.5),(18,-34,-3.5),
        (31,16,3.5),(24,24,5),(-2,14,7.5),(-30,-2,8),(-62,-16,3.4),(48,0,4.6),(46,46,12),(97,72,25),(129,91,35),(150,122,43.5),(178,117,44),
        (138,215,55),(54,186,57.5),(10,157,55),(60,250,54.5),(-120,-20,2.5),(-20,-60,-9),(-37,-135,-32)]
C = np.array(CTRL, float)
rbf = RBFInterpolator(C[:, :2], C[:, 2] - samp(H, C[:, 0], C[:, 1]), kernel='linear', smoothing=.5)
sub = 8; sg = np.arange(0, N, sub); SX, SZ = np.meshgrid(gx[sg], gz[sg])
corr = rbf(np.c_[SX.ravel(), SZ.ravel()]).reshape(SX.shape)
dist = cKDTree(C[:, :2]).query(np.c_[SX.ravel(), SZ.ravel()])[0].reshape(SX.shape)
corr *= np.exp(-(np.maximum(dist - 18, 0) / 45) ** 2)
H += ndi.zoom(ndi.gaussian_filter(corr, .8), (N / len(sg)), order=1)[:N, :N]

# ------------------------------------------------------------------ OSM
osm = json.load(open(f'{ROOT}/tools/data/osm_alishan.json'))
LL = {int(k): ((v[1] - LON0) * MX, -(v[0] - LAT0) * MZ) for k, v in osm['nodes'].items()}
WAY = {w['id']: w for w in osm['ways']}
def pts(i): return [LL[n] for n in WAY[i]['nodes']]

def chaikin(p, it=2):
    p = np.asarray(p, float)
    for _ in range(it):
        if len(p) < 3: return p
        q = [p[0]]
        for a, b in zip(p[:-1], p[1:]):
            L = np.hypot(*(b - a)[:2]); t = min(.25, 2.6 / max(L, 1e-6))
            q += [a + (b - a) * t, b - (b - a) * t]
        p = np.array([q[0]] + q[2:-2] + [p[-1]])
    return p
def resample(p, step=.5):
    p = np.asarray(p, float); d = np.r_[0, np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))]
    n = max(2, int(round(d[-1] / step)) + 1); s = np.linspace(0, d[-1], n)
    return np.c_[[np.interp(s, d, p[:, k]) for k in range(p.shape[1])]].T
def offset(p, o):
    t = np.gradient(p[:, :2], axis=0); t /= np.linalg.norm(t, axis=1)[:, None] + 1e-9
    return p[:, :2] + np.c_[-t[:, 1], t[:, 0]] * (np.asarray(o)[:, None] if np.ndim(o) else o)

# ------------------------------------------------------------------ railway
st = pts(789792698)                         # (-93,-42) ... (13,9)
core = [(16.4, 10.9), (13, 9), (0, 1), (-28, -14.5), (-56, -30), (-74, -37.2), (-93, -42)]
A = resample(chaikin(core + pts(871803298)[1:], 3), 1.0)
bpts = [p for p in pts(573029765)[::-1]][1:]
B0 = offset(resample(chaikin(core, 3), 1.0), -3.3)        # siding on the hill side (+ is stream side)
B = resample(chaikin([tuple(p) for p in B0[2:80:6]] + bpts, 2), 1.0)
sA = np.r_[0, np.cumsum(np.hypot(*np.diff(A, axis=0).T))]; sB = np.r_[0, np.cumsum(np.hypot(*np.diff(B, axis=0).T))]
yA = -np.maximum(sA - 135, 0) * .045; yB = np.maximum(sB - 118, 0) * .05
inb = lambda p: (p[:, 0] > X0 - 30) & (p[:, 0] < X0 + N + 30) & (p[:, 1] > Z0 - 30) & (p[:, 1] < Z0 + N + 30)
railA = np.c_[A[:, 0], yA, A[:, 1]][inb(A)]; railB = np.c_[B[:, 0], yB, B[:, 1]][inb(B)]
rail = np.vstack([railA, railB]); rt = cKDTree(rail[:, [0, 2]])
rd, ri = rt.query(np.c_[GX.ravel(), GZ.ravel()]); rd = rd.reshape(N, N); ry = rail[ri, 1].reshape(N, N)
def smooth(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
w = 1 - smooth(3.2, 9.0, rd); H = H * (1 - w) + (ry - .42) * w

# ------------------------------------------------------------------ stream (Alishan Creek + Shenyi weirs)
S = resample(chaikin(pts(494580199), 2), 1.0)
S = S[inb(S)]; 
sh = ndi.gaussian_filter1d(samp(ndi.gaussian_filter(H, 3), S[:, 0], S[:, 1]) - 2.2, 6)
sd = lambda x, z: int(np.argmin((S[:, 0] - x) ** 2 + (S[:, 1] - z) ** 2))
ib = sd(31, 15); iw = sd(20, -3)
sh = np.minimum.accumulate(sh)
# hand-tuned profile round the station from photos: cascade under bridge, pools, three arched weirs, then steep gorge
key = [(ib - 95, sh[ib - 95]), (ib - 40, 9.5), (ib - 14, 3.2), (ib, 1.1), (ib + 7, .4), (ib + 15, -3.1), (ib + 28, -3.4), (ib + 29, -4.5),
       (ib + 42, -4.7), (ib + 43, -5.8), (ib + 57, -6.0), (ib + 58, -7.1), (ib + 74, -7.3), (ib + 75, -8.6), (ib + 92, -9.0), (min(ib + 260, len(S) - 1), sh[min(ib + 260, len(S) - 1)])]
kx = [k[0] for k in key]; ky = [k[1] for k in key]
idx = np.arange(len(S)); m = (idx >= kx[0]) & (idx <= kx[-1]); sh[m] = np.interp(idx[m], kx, ky)
sh = np.minimum.accumulate(sh)
stt = cKDTree(S); d2, i2 = stt.query(np.c_[GX.ravel(), GZ.ravel()]); d2 = d2.reshape(N, N); bed = sh[i2].reshape(N, N); si = i2.reshape(N, N)
eng = np.exp(-((si - (ib + 40)) / 48.0) ** 4)               # engineered, wide, walled channel near station
half = 1.5 + 2.7 * eng; bank = half + 1.0 + 1.0 * eng
inner = bed - .55
wall_top = bed + 2.4 * eng + 1.0 * (1 - eng)
t1 = smooth(0, 1, (d2 - half) / (bank - half))
cut = inner * (1 - t1) + wall_top * t1
outer = smooth(0, 1, (d2 - bank) / (7 + 7 * eng))
Hs = np.where(d2 < bank, cut, np.minimum(np.maximum(H, wall_top) * outer + wall_top * (1 - outer), np.maximum(H, wall_top)))
infl = 1 - smooth(16, 24, d2)
H = Hs * infl + H * (1 - infl)

# ------------------------------------------------------------------ path network
deck_y = .92
STN = [(14, 18), (17, 13), (20.5, 8.5), (12, 1.5), (5.5, -4.2), (-24, -20.5), (-52, -34.2), (-56, -36), (-60, -37), (-79, -43), (-82, -44), (-107, -51)]
trail = dict(  # id: (name, kind, width)
  station=('station', 'promenade', 2.6))
def setend(p, a=None, b=None):
    p = list(p); 
    if a: p[0] = a
    if b: p[-1] = b
    return p
T2 = pts(820366729)
P = [
  ('station', STN, 'promenade', 2.8, {0:5.0,1:5.0,2:5.0,3:3.2,4:deck_y,5:deck_y,6:.5,7:.12,8:.05,9:-.1}),
  ('cross', [(-56, -36), (-59, -31), (-60, -28)], 'cross', 2.6, {0:.12,1:.1,2:.35}),
  ('hillpath', pts(352866002), 'promenade', 2.2, {0:.3,1:.35,2:.35,3:.9}),
  ('pav', [(-60, -28), (-61, -22), (-61.5, -18.5)], 'stone', 3.4, {0:.35,1:3.3,2:3.4}),
  ('west0', [(-100, -36), (-86, -36)], 'stone', 2.0, {}),
  ('west1', pts(1117284026), 'deck', 1.8, {}),
  ('logwalk', [(-94, -30), (-85, -29), (-75,-25.6), (-66, -22.6), (-61.5, -18.5)], 'deck', 1.8, {4:3.4}),
  ('t1a', pts(352866005), 'deck', 2.0, {}),
  ('t1b', pts(352866013), 'deck', 2.0, {}),
  ('t1c', pts(352866006), 'deck', 2.0, {}),
  ('t1d', pts(1117284025), 'deck', 2.0, {}),
  ('plaza', pts(753507710), 'deck', 2.6, {}),
  ('school', pts(1117277873), 'stone', 3.0, {}),
  ('ciyun1', pts(372331360), 'stone', 2.0, {}),
  ('ciyun2', pts(372331358), 'stone', 2.0, {}),
  ('museum', pts(352865999), 'stone', 3.2, {}),
  ('valley', pts(352866012), 'stone', 2.2, {0:5.0}),
  ('susp', [(152, 126), (177, 116)], 'susp', 1.7, {}),
  ('t2join', [(22, 24), (25, 21)], 'stone', 3.0, {0:5.0,1:5.0}),
  ('arch', [(25, 21), (38, 9)], 'arch', 3.0, {0:5.0,1:5.0}),
  ('t2a', [(38, 9), (41, 7)], 'stone', 2.8, {0:5.0,1:5.0}),
  ('t2', T2, 'deck', 2.0, {0:5.0}),
  ('t2exit', pts(352866001), 'deck', 2.0, {}),
  ('westtrail', pts(372331359), 'stone', 1.9, {}),
  ('west2', pts(1117277874), 'stone', 2.0, {}),
  ('west3', pts(1117277875), 'stone', 2.4, {}),
]
giants = []
for p in osm['pois']:
    t = p['tags']; nm = t.get('name', '')
    if t.get('natural') == 'tree' and (nm.startswith('巨木群no.') or nm in ('千歲檜', '香林神木')):
        x, z = (p['lon'] - LON0) * MX, -(p['lat'] - LAT0) * MZ
        giants.append(dict(no=int(nm.split('.')[1]) if 'no.' in nm else (37 if nm == '千歲檜' else 38), x=x, z=z,
                           d=float(t['diameter'].rstrip('m')), h=float(t['height'])))
giants.sort(key=lambda g: g['no'])

# geometry
nodes = {}; paths = []
def key2(p): return (round(p[0] * 2), round(p[1] * 2))
def nid(p):
    for k in nodes:
        if math.hypot(nodes[k][0] - p[0], nodes[k][1] - p[1]) < 1.6: return k
    nodes[len(nodes)] = (float(p[0]), float(p[1])); return len(nodes) - 1
allj = {}
for name, pl, kind, wd, fix in P:
    pl = [tuple(map(float, p[:2])) for p in pl]
    fx = {}
    c = chaikin(pl, 2 if kind not in ('susp', 'arch') else 0); r = resample(c, .5)
    for i, v in fix.items():
        fx[int(np.argmin((r[:, 0] - pl[i][0]) ** 2 + (r[:, 1] - pl[i][1]) ** 2))] = v
    paths.append(dict(name=name, kind=kind, w=wd, p=r, fix=fx))
# keep trunks clear of the boardwalk (OSM accuracy is a few metres)
allp = np.vstack([p['p'] for p in paths]); pt = cKDTree(allp)
for g in giants:
    need = g['d'] * .5 * 1.45 + 1.9
    for _ in range(12):
        d, i = pt.query((g['x'], g['z']))
        if d >= need: break
        v = np.array([g['x'], g['z']]) - allp[i]; v = v / (np.linalg.norm(v) + 1e-6); g['x'] += v[0] * (need - d + .05); g['z'] += v[1] * (need - d + .05)
# solve heights over the whole graph
var = []; off = []; k = 0
for p in paths: off.append(k); k += len(p['p'])
M = k; I = []; J = []; V = []; R = []; row = 0
def add(cols, vals, rhs, w):
    global row
    for c, v in zip(cols, vals): I.append(row); J.append(c); V.append(v * w)
    R.append(rhs * w); row += 1
clear = {'deck': .75, 'promenade': .35, 'stone': .06, 'cross': .1, 'susp': 6, 'arch': 4, }
Hs3 = ndi.gaussian_filter(H, 2.0)
xy = np.vstack([p['p'] for p in paths]); lens = np.zeros(M)
for p, o in zip(paths, off):
    n = len(p['p']); tgt = samp(Hs3, p['p'][:, 0], p['p'][:, 1]) + clear[p['kind']]
    wdata = {'susp': 0.0, 'arch': 0.0}.get(p['kind'], .035)
    if p['name'] == 'station': wdata = .004
    for i in range(n):
        if wdata: add([o + i], [1], tgt[i], wdata)
        if 0 < i < n - 1: add([o + i - 1, o + i, o + i + 1], [1, -2, 1], 0, 6.0 if p['kind'] in ('susp', 'arch') else 3.0)
        if i: add([o + i, o + i - 1], [1, -1], 0, .25)
    for i, v in p['fix'].items(): add([o + i], [1], v, 30)
# junctions: every path end touching any other sampled path
tr = cKDTree(xy); junctions = []
for a, (p, o) in enumerate(zip(paths, off)):
    for e in (0, len(p['p']) - 1):
        cand = [c for c in tr.query_ball_point(p['p'][e], 1.7) if not (o <= c < o + len(p['p']))]
        if cand:
            best = {}
            for c in cand:
                b = max(i for i, oo in enumerate(off) if oo <= c); dd = np.hypot(*(xy[c] - p['p'][e]))
                if b not in best or dd < best[b][1]: best[b] = (c, dd)
            for b, (c, dd) in best.items(): add([o + e, c], [1, -1], 0, 40)
            junctions.append([float(p['p'][e][0]), float(p['p'][e][1])])
AA = sparse.csr_matrix((V, (I, J)), shape=(row, M)); yy = spsolve((AA.T @ AA).tocsc(), AA.T @ np.array(R))
for p, o in zip(paths, off): p['y'] = yy[o:o + len(p['p'])]
# re-solve ordering pass: conform terrain to the paths
PX = np.vstack([np.c_[p['p'], p['y'], np.full(len(p['p']), p['w'] / 2), np.full(len(p['p']), {'deck':0,'promenade':1,'stone':2,'cross':3,'susp':4,'arch':5}[p['kind']])] for p in paths])
rngc = ndi.gaussian_filter(rng.standard_normal((N, N)), 7); rngc /= rngc.std()
clr = np.where(PX[:, 4] == 0, .55 + .28 * np.clip(samp(rngc, PX[:, 0], PX[:, 1]), -1.2, 2.4), np.where(PX[:, 4] == 1, .32, np.where(PX[:, 4] == 2, .05, .2)))
solid = PX[:, 4] < 4
sel = np.flatnonzero(solid); tp = cKDTree(PX[sel, :2])
D, Ii = tp.query(np.c_[GX.ravel(), GZ.ravel()], k=6, distance_upper_bound=16)
Dm = np.where(np.isfinite(D), D, 1e3); wi = 1 / (Dm + .3) ** 3; idxs = np.where(np.isfinite(D), Ii, 0)
ty = ((PX[sel, 2] - clr[sel])[idxs] * wi).sum(1) / wi.sum(1)
dp = Dm[:, 0].reshape(N, N); hw = PX[sel, 3][idxs[:, 0]].reshape(N, N); ty = ty.reshape(N, N); knd = PX[sel, 4][idxs[:, 0]].reshape(N, N)
wp = 1 - smooth(0, 1, (dp - hw - .8) / np.where(knd == 2, 4.5, 6.5)); wp = np.where(dp < 900, wp, 0)
prot = np.clip(smooth(1.0, 6.0, d2 - half) + (dp < hw + .6), 0, 1)   # do not bury the stream
railprot = smooth(2.6, 4.2, rd)
wp = wp * np.maximum(prot * railprot, 0)
H = H * (1 - wp) + ty * wp
# polygons -----------------------------------------------------------
polys = []
def poly(name, pp, y, kind): polys.append(dict(name=name, kind=kind, y=round(float(y), 2), p=[[round(float(a), 2), round(float(b), 2)] for a, b in pp]))
core1 = resample(chaikin(core, 3), 1.0); sC = np.r_[0, np.cumsum(np.hypot(*np.diff(core1, axis=0).T))]
s0, s1 = 6, 62; seg = core1[(sC >= s0) & (sC <= s1)]; ss = sC[(sC >= s0) & (sC <= s1)]
wide = 9.6 + 3.6 * (smooth(9, 12, ss) - smooth(27, 31, ss)) - 5.6 * smooth(50, 60, ss)
inner_e = offset(seg, 1.42); outer_e = offset(seg, wide)
poly('platform', np.vstack([inner_e, outer_e[::-1]]), deck_y, 'herring')
def path_y(x, z): 
    d, i = cKDTree(PX[:, :2]).query((x, z)); return PX[i, 2]
v1 = [LL[n] for n in WAY[1117277862]['nodes']][:-1]; v2 = [LL[n] for n in WAY[1117277864]['nodes']][:-1]
yv1 = path_y(173, -33) - .1; poly('lookout28up', v1, path_y(171, -37) + .1, 'deck'); poly('lookout28', v2, path_y(149, -49), 'deck')
def disc(cx, cz, r, n=28): return [(cx + math.cos(a) * r, cz + math.sin(a) * r) for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]
pag = (41.5, 190.5); poly('pagoda', disc(*pag, 5.2), path_y(46, 186), 'deck')
xg = [g for g in giants if g['no'] == 38][0]; poly('xianglin', disc(xg['x'], xg['z'], 7.4), path_y(xg['x'] + 3, xg['z'] + 4), 'deckring')
poly('pavilion', [(-69, -21), (-61, -20.4), (-55, -19), (-55, -12.4), (-70, -14)], 3.4, 'stone')
poly('ciyunyard', [(-60, 172), (-24, 180), (-13, 160), (-1, 153), (4, 160), (-14, 186), (-40, 190), (-62, 184)], path_y(-23, 187), 'stone')
# flatten under polygons
from matplotlib.path import Path as MP
for q in polys:
    mp = MP(np.array(q['p'])); c = np.array(q['p']).mean(0); R0 = np.hypot(*(np.array(q['p']) - c).T).max() + 9
    b = (np.abs(GX - c[0]) < R0) & (np.abs(GZ - c[1]) < R0)
    ins = np.zeros((N, N), bool); ins[b] = mp.contains_points(np.c_[GX[b], GZ[b]])
    d = ndi.distance_transform_edt(~ins); g = {'herring': .7, 'deck': .5, 'deckring': .3, 'stone': .04}[q['kind']]
    if q['name'] == 'platform':
        H = np.where(ins, np.minimum(H, q['y'] - g), H)
    else:
        ww = (1 - smooth(0, 5, d)) * smooth(.5, 4, d2 - half); H = H * (1 - ww) + (q['y'] - g) * ww
    q['_in'] = ins
# rails again (paths must not lift ballast)
w = 1 - smooth(2.2, 3.4, rd); H = np.where(w > 0, H * (1 - w) + np.minimum(ry - .30, 1e9) * w, H)
# micro relief away from walkways
n1 = ndi.gaussian_filter(rng.standard_normal((N, N)), 2.2); n2 = ndi.gaussian_filter(rng.standard_normal((N, N)), 6)
rough = (n1 / n1.std() * .10 + n2 / n2.std() * .22) * smooth(1.2, 5, dp - hw) * smooth(3.5, 8, rd) * smooth(2, 6, d2 - bank)
for q in polys: rough *= ~q['_in']
H += rough
# mounds round giants
for g in giants:
    d = np.hypot(GX - g['x'], GZ - g['z']); H += .55 * np.exp(-(d / (g['d'] * .9 + .8)) ** 2) * smooth(.4, 1.6, dp - hw)
# safety: terrain always below walking surface
cap = np.where(dp < hw + .7, ty + .02, 1e9); H = np.minimum(H, cap)
for g in giants: g['y'] = float(samp(H, g['x'], g['z']))

# ------------------------------------------------------------------ masks, buildings, trees
bld = []; bmask = np.zeros((N, N), bool)
for wy in osm['ways']:
    if 'building' in wy['tags']:
        q = np.array([LL[n] for n in wy['nodes']])
        if (q[:, 0].min() < X0 + 8) or (q[:, 0].max() > X0 + N - 8) or q[:, 1].min() < Z0 + 8 or q[:, 1].max() > Z0 + N - 8: continue
        bb = (GX > q[:, 0].min() - 4) & (GX < q[:, 0].max() + 4) & (GZ > q[:, 1].min() - 4) & (GZ < q[:, 1].max() + 4)
        ins = np.zeros((N, N), bool); ins[bb] = MP(q).contains_points(np.c_[GX[bb], GZ[bb]]); 
        if wy['id'] in (361208696,): continue
        bmask |= ins
        if wy['id'] in (1117277870, 1117277867): continue
        yb = float(np.percentile(H[ins], 60)) if ins.any() else 0
        ds = ndi.distance_transform_edt(~ins); ww = (1 - smooth(1, 7, ds)) * smooth(1.0, 3.0, dp - hw); H = H * (1 - ww) + yb * ww
        bld.append(dict(id=wy['id'], name=wy['tags'].get('name', ''), y=round(yb, 2), p=[[round(float(a), 2), round(float(b), 2)] for a, b in q[:-1]]))
road = [494580207, 494580208, 494580209, 494580210, 1137994873, 1137994872, 1117284019, 1117277877]
rp = np.vstack([resample(np.array(pts(i)), 1.0) for i in road]); dr = cKDTree(rp).query(np.c_[GX.ravel(), GZ.ravel()])[0].reshape(N, N)
clearing = [(62, 262, 24), (228, 96, 27), (232, 60, 22), (262, 170, 12), (-20, 172, 13), (292, 300, 22), (170, 226, 10), (-66, -24, 9), (60, -2, 6), (270, 205, 14)]
cl = np.zeros((N, N))
for x, z, r in clearing: cl = np.maximum(cl, 1 - smooth(r * .8, r * 1.1, np.hypot(GX - x, GZ - z)))
polyin = np.zeros((N, N), bool)
for q in polys: polyin |= q['_in']
dpoly = ndi.distance_transform_edt(~polyin); dbld = ndi.distance_transform_edt(~bmask)
gt = cKDTree([(g['x'], g['z']) for g in giants]); gd, gi = gt.query(np.c_[GX.ravel(), GZ.ravel()]); gr = np.array([g['d'] for g in giants])[gi]; gclear = (gd - gr * .8).reshape(N, N)
trees = []; cell = 3.35
np_noise = ndi.gaussian_filter(rng.standard_normal((N, N)), 14); np_noise /= np_noise.std()
A_, B_ = np.meshgrid(np.arange(X0 + 3, X0 + N - 4, cell), np.arange(Z0 + 3, Z0 + N - 4, cell))
cx = (A_ + rng.uniform(-.42, .42, A_.shape) * cell).ravel(); cz = (B_ + rng.uniform(-.42, .42, A_.shape) * cell).ravel()
g_ = lambda a: samp(a, cx, cz, 0)
vdp, vrd, vd2, vdr, vcl, vdb, vdpo, vgc, vn, vhw, vbk = map(g_, (dp, rd, d2, dr, cl, dbld, dpoly, gclear, np_noise, hw, bank))
slope = np.hypot(*np.gradient(ndi.gaussian_filter(H, 2)))
keepp = .74 + .1 * vn; keepp = np.where(vdp > 70, keepp * .62, keepp); keepp = np.where(vdp > 160, keepp * .8, keepp)
ok = (vdp > vhw + 1.0) & (vrd > 4.4) & (vd2 > vbk + 1.4) & (vdr > 3.4) & (vcl < .5) & (vdb > 2.2) & (vdpo > 1.5) & (vgc > 2.0) & (rng.random(cx.shape) < keepp)
for x, z, c_dp, c_rd, c_d2, n_ in zip(cx[ok], cz[ok], vdp[ok], vrd[ok], vd2[ok], vn[ok]):
    station_hill = math.exp(-((x + 25) ** 2 + (z - 2) ** 2) / 45 ** 2) + math.exp(-((x + 70) ** 2 + (z + 8) ** 2) / 30 ** 2)
    pb = .05 + .38 * min(station_hill, 1) * (z > .55 * x - 2) + .22 * math.exp(-c_d2 / 9) + .10 * max(n_ - .6, 0)
    r = rng.random(); sp = 2 if r < pb else (1 if r < pb + .09 else 0)
    hgt = {0: rng.normal(28, 3.4), 1: rng.normal(23, 4), 2: rng.normal(10.5, 2.6)}[sp]
    trees.append((x, z, sp, np.clip(hgt, 5, 40), np.clip(rng.normal(1, .17), .6, 1.6), rng.random()))
T = np.array(trees)
rec = np.zeros(len(T), dtype=[('x', '<u2'), ('z', '<u2'), ('s', 'u1'), ('h', 'u1'), ('g', 'u1'), ('r', 'u1')])
rec['x'] = (T[:, 0] - X0) / 768 * 65535; rec['z'] = (T[:, 1] - Z0) / 768 * 65535; rec['s'] = T[:, 2]; rec['h'] = T[:, 3] * 6; rec['g'] = T[:, 4] * 150; rec['r'] = T[:, 5] * 255
# canopy openness
can = np.zeros((N, N)); ix = np.clip((T[:, 0] - X0).astype(int), 0, N - 1); iz = np.clip((T[:, 1] - Z0).astype(int), 0, N - 1)
np.add.at(can, (iz, ix), np.where(T[:, 2] == 2, .8, 1.0))
for g in giants: can[int(g['z'] - Z0), int(g['x'] - X0)] += 3
dens = ndi.gaussian_filter(can, 5.5) * 13.0
openness = np.clip(np.exp(-dens * 1.25), 0, 1); openness = np.clip((openness - .18) / .72, 0, 1)
# ground masks
wear = np.clip(1 - smooth(0, 2.4, dp - hw), 0, 1) * (knd != 0) * .9; wear = np.maximum(wear, (1 - smooth(1.5, 3.2, dr)))
mossn = ndi.gaussian_filter(rng.standard_normal((N, N)), 3.0); mossn /= mossn.std()
cover = np.clip(.62 + .22 * mossn + .25 * np_noise * .5 - .7 * smooth(.75, 1.4, slope), 0, 1)
cover *= smooth(.1, 1.6, dp - hw) * smooth(3.2, 5.5, rd) * smooth(0, 1.2, d2 - bank * .92) * smooth(2.6, 4.2, dr) * smooth(.3, 1.5, dbld) * (~polyin)
gravel = np.maximum(1 - smooth(3.0, 4.4, rd + .3 * mossn), 0)
mask = np.stack([wear, cover, openness, gravel], -1)
Image.fromarray((np.clip(mask[..., :3], 0, 1) * 255).astype('u1'), 'RGB').save(f'{OUT}/mask_rgb.png'); Image.fromarray((np.clip(gravel, 0, 1) * 255).astype('u1')).save(f'{OUT}/mask_a.png')
hmin, hmax = float(H.min()), float(H.max())
def wbin(path, arr):   # row-delta + gzip
    a = arr.astype('<u2'); d = a.copy(); d[:, 1:] = a[:, 1:] - a[:, :-1]
    open(path, 'wb').write(gzip.compress(np.stack([(d & 255).astype('u1'), (d >> 8).astype('u1')]).tobytes(), 9, mtime=0))
wbin(f'{OUT}/near.bin', np.round((H - hmin) / (hmax - hmin) * 65535))
open(f'{OUT}/trees.bin', 'wb').write(gzip.compress(rec.tobytes(), 9, mtime=0))
# ------------------------------------------------------------------ far terrain
FS = 26000.0; FN = 512; fx = (np.arange(FN) / (FN - 1) - .5) * FS; FX, FZ = np.meshgrid(fx, fx); fla, flo = to_ll(FX, FZ)
f12 = dem_sampler(12, fla.min(), flo.min(), fla.max(), flo.max()); F = f12(fla, flo) - EL0 - 8
fmin, fmax = float(F.min()), float(F.max()); wbin(f'{OUT}/far.bin', np.round((F - fmin) / (fmax - fmin) * 65535))
# ------------------------------------------------------------------ railings
clrtree = cKDTree(PX[:, :2]); pid = np.concatenate([np.full(len(p['p']), i) for i, p in enumerate(paths)])
rails = []
def in_poly(x, z, grow=0.0): 
    j, i = int(round(z - Z0)), int(round(x - X0)); return any(q['name'] not in ('platform',) and dpq[q['name']][j, i] <= grow for q in polys)
dpq = {q['name']: ndi.distance_transform_edt(~q['_in']) for q in polys}
for a, p in enumerate(paths):
    if p['kind'] not in ('deck', 'promenade', 'arch', 'susp'): continue
    q3 = np.c_[p['p'], p['y']]
    for side in (-1, 1):
        o = offset(q3, side * (p['w'] / 2 - .06)); cur = []
        for i in range(len(o)):
            x, z = o[i]; near = [c for c in clrtree.query_ball_point((x, z), 2.6) if pid[c] != a]
            blocked = any(np.hypot(PX[c, 0] - x, PX[c, 1] - z) < PX[c, 3] + .05 for c in near) or in_poly(x, z, .4)
            blocked |= samp(rd, x, z) < 2.0
            if p['name'] == 'station' and MP(np.array(polys[0]['p'])).contains_point((x, z), radius=.35): blocked = True
            if blocked:
                if len(cur) > 3: rails.append((p['kind'], cur))
                cur = []
            else: cur.append([round(float(x), 2), round(float(q3[i, 2]), 2), round(float(z), 2)])
        if len(cur) > 3: rails.append((p['kind'], cur))
W3 = lambda a, y: [[round(float(x), 2), round(float(h), 3), round(float(z), 2)] for (x, z), h in zip(a, y)]
ss_ = slice(max(ib - 160, 0), min(ib + 190, len(S)))
world = dict(
  meta=dict(origin=[LAT0, LON0, EL0], near=dict(n=N, x0=X0, z0=Z0, min=round(hmin, 3), max=round(hmax, 3)), far=dict(n=FN, size=FS, min=round(fmin, 2), max=round(fmax, 2)), trees=len(T),
            credit='© OpenStreetMap contributors (ODbL); Terrain Tiles (Mapzen/Tilezen, AWS Open Data)'),
  paths=[dict(name=p['name'], kind=p['kind'], w=p['w'], p=W3(p['p'], p['y'])) for p in paths],
  rails=dict(A=[[round(float(v), 2) for v in r] for r in railA], B=[[round(float(v), 2) for v in r] for r in railB]),
  platform=dict(core=[[round(float(a), 2), round(float(b), 2)] for a, b in core1], s0=s0, s1=s1),
  stream=[[round(float(a), 2), round(float(h), 2), round(float(b), 2), round(float(1.5 + 2.7 * math.exp(-((i + ss_.start - (ib + 40)) / 48.0) ** 4)), 2)] for i, ((a, b), h) in enumerate(zip(S[ss_], sh[ss_]))], streamBridge=ib - ss_.start,
  polys=[{k: v for k, v in q.items() if k[0] != '_'} for q in polys],
  railings=[dict(kind=k, p=c) for k, c in rails], buildings=bld, pagoda=list(pag),
  roads=[[[round(float(a), 1), round(float(samp(H, a, b)), 2), round(float(b), 1)] for a, b in resample(np.array(pts(i)), 3.0)] for i in road],
  giants=[{k: round(v, 2) if isinstance(v, float) else v for k, v in g.items()} for g in giants])
json.dump(world, open(f'{OUT}/world.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print('trees', len(T), 'H', hmin, hmax, 'far', fmin, fmax, 'paths', sum(len(p['p']) for p in paths) * .5, 'm', 'railings', len(rails), 'bld', len(bld))
for p in paths:
    s = np.abs(np.gradient(p['y'])) / .5; print(f"{p['name']:10s} L={len(p['p'])*.5:5.0f} y {p['y'][0]:6.1f}->{p['y'][-1]:6.1f} maxslope {s.max():.2f}")
if '--debug' in sys.argv:
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt; from matplotlib.colors import LightSource
    fig, ax = plt.subplots(1, 2, figsize=(26, 13)); e = (X0, X0 + 768, Z0 + 768, Z0)
    ax[0].imshow(LightSource(315, 45).shade(H, plt.cm.terrain, vert_exag=1, blend_mode='soft'), extent=e); ax[0].contour(GX, GZ, H, levels=np.arange(-60, 120, 4), colors='k', linewidths=.25)
    ax[1].imshow(mask[..., :3], extent=e); ax[1].plot(T[:, 0], T[:, 1], 'g,', ms=1)
    for a_ in ax:
        for p in paths: a_.plot(p['p'][:, 0], p['p'][:, 1], lw=1)
        a_.plot(railA[:, 0], railA[:, 2], 'k', lw=1); a_.plot(railB[:, 0], railB[:, 2], 'r', lw=1); a_.plot(S[:, 0], S[:, 1], 'c', lw=1)
        for g in giants: a_.plot(g['x'], g['z'], 'mo', ms=3); a_.text(g['x'], g['z'], str(g['no']), fontsize=7)
        a_.set_xlim(-200, 260); a_.set_ylim(320, -110)
    plt.tight_layout(); plt.savefig(sys.argv[sys.argv.index('--debug') + 1], dpi=70)
