#!/usr/bin/env python3
"""Bakes foliage cards (albedo+alpha, normal, AO) with Blender/Cycles from procedurally grown botany.
usage: bake_foliage.py <cell> <out_dir>   (one cell per process so cells can run in parallel)"""
import sys, math, os, random
import numpy as np, bpy
cell, out = sys.argv[-2], sys.argv[-1]; os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(sum(map(ord, cell)))
V, F, C = [], [], []; NV = 0
def tri_mesh(v, f, c):
    global NV
    b = NV; NV += len(v); V.append(np.asarray(v, float)); F.append(np.asarray(f, int) + b); C.append(np.broadcast_to(np.asarray(c, float), (len(v), 3)))
def norm(v): return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-9)
def tube(p, r, col, n=5):
    p = np.asarray(p, float); t = norm(np.gradient(p, axis=0)); up = np.array([0, 0, 1.0]); a = norm(np.cross(t, up + 1e-3)); b = np.cross(t, a)
    r = np.broadcast_to(r, len(p)); an = np.linspace(0, 2 * np.pi, n, endpoint=False)
    v = (p[:, None] + (a[:, None] * np.cos(an)[None, :, None] + b[:, None] * np.sin(an)[None, :, None]) * r[:, None, None]).reshape(-1, 3)
    f = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n) for i in range(len(p) - 1) for j in range(n)] + [(i * n + j, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(p) - 1) for j in range(n)]
    tri_mesh(v, f, col)
def curve(o, d, L, n=14, bend=0.0, zb=0.0, wob=.04):
    p = [np.array(o, float)]; d = norm(np.array(d, float)); a = 0
    for i in range(n):
        ang = bend / n + rng.normal(0, wob); c, s = math.cos(ang), math.sin(ang); d = np.array([d[0] * c - d[1] * s, d[0] * s + d[1] * c, d[2] + zb / n]); p.append(p[-1] + norm(d) * L / n)
    return np.array(p)
def at(p, t):
    k = t * (len(p) - 1); i = min(int(k), len(p) - 2); f = k - i; return p[i] * (1 - f) + p[i + 1] * f, norm(p[i + 1] - p[i])
def rot2(d, a): c, s = math.cos(a), math.sin(a); return np.array([d[0] * c - d[1] * s, d[0] * s + d[1] * c, d[2]])
# ---------------------------------------------------------------- Cryptomeria: rope-like shoots of awl needles
def awl_shoot(p, ln, col0, col1, dens=1.0):
    L = np.linalg.norm(np.diff(p, axis=0), axis=1).sum(); n = int(L / .0021 * dens)
    for k in range(n):
        t = k / n; q, d = at(p, t); a = k * 2.39996; u = norm(np.cross(d, [0.3, .2, 1])); w = np.cross(d, u); r = u * math.cos(a) + w * math.sin(a)
        l = ln * (1 - .45 * t ** 3) * rng.uniform(.8, 1.15); base = q + r * .0012; m = q + r * l * .55 + d * l * .45; tip = q + r * l * .72 + d * l * 1.02; s = np.cross(d, r) * .0021
        c = np.array(col0) * (1 - t) + np.array(col1) * t; c = c * rng.uniform(.72, 1.25)
        tri_mesh([base - s, base + s, m + s * .8, m - s * .8, tip], [(0, 1, 2), (0, 2, 3), (3, 2, 4)], [c * .6, c * .6, c, c, c * 1.35])
def cedar(var):
    main = curve((0.0, -.52, 0), (0.04 if var else -.05, 1, .05), 1.0, 20, .25 if var else -.2, -.1, .03); tube(main, np.linspace(.0065, .002, len(main)), (.12, .075, .04))
    g0, g1 = (.030, .062, .018), (.085, .150, .035)
    for i, t in enumerate(np.linspace(.05, .97, 40 if var else 36)):
        q, d = at(main, t); s = 1 if i % 2 else -1; L = (.42 * (1 - t) ** .75 + .08) * rng.uniform(.75, 1.15) * (min(1, .55 + t * 3)); a = s * rng.uniform(.65, 1.0)
        sh = curve(q, rot2(d, a) + np.array([0, 0, rng.uniform(-.5, .5)]), L, 10, -s * rng.uniform(.25, .7), -.2, .05)
        dead = rng.random() < .07; c0, c1 = ((.12, .06, .025), (.2, .1, .04)) if dead else (g0, g1)
        tube(sh, np.linspace(.0026, .0012, len(sh)), (.07, .07, .03), 4); awl_shoot(sh, .023, c0, c1, .8)
        if L > .13:
            for j, u in enumerate(np.linspace(.18, .86, max(2, int(L / .034)))):
                q2, d2 = at(sh, u); s2 = 1 if j % 2 else -1; l2 = L * .38 * (1.05 - u) * rng.uniform(.7, 1.3) + .03
                sh2 = curve(q2, rot2(d2, s2 * rng.uniform(.5, .85)) + np.array([0, 0, rng.uniform(-.6, .6)]), l2, 7, -s2 * .4, 0, .05); awl_shoot(sh2, .020, c0, c1, .8)
    awl_shoot(main[6:], .024, g0, g1, .7)
# ---------------------------------------------------------------- Chamaecyparis: flat scale-leaf sprays
def scale_shoot(p, w, c0, c1):
    L = np.linalg.norm(np.diff(p, axis=0), axis=1).sum(); n = max(3, int(L / .0024))
    for k in range(n):
        t = k / n; q, d = at(p, t); s = norm(np.array([-d[1], d[0], 0])); ww = w * (1 - .4 * t); c = (np.array(c0) * (1 - t) + np.array(c1) * t) * rng.uniform(.75, 1.22)
        for sg in (-1, 1): tri_mesh([q, q + s * sg * ww + d * .0018 + [0, 0, .0006], q + d * .0052 + s * sg * ww * .35], [(0, 1, 2)], [c * .7, c * 1.1, c])
        tri_mesh([q - s * ww * .5 + [0, 0, .0009], q + s * ww * .5 + [0, 0, .0009], q + d * .0042 + [0, 0, .0012]], [(0, 1, 2)], [c * .85, c * .85, c * 1.15])
def cypress(var):
    c0, c1 = (.045, .088, .022), (.125, .200, .045)
    def rec(q, d, L, o, z):
        p = curve(q, d, L, 9, rng.uniform(-.25, .25), z, .05); 
        if o < 2: tube(p, np.linspace(.0045 if o == 0 else .0018, .001, len(p)), (.13, .07, .035) if o == 0 else (.09, .085, .03), 4)
        scale_shoot(p[2:] if o == 0 else p, .0021 if o < 3 else .0017, c0, c1)
        if o >= 3: return
        for i, t in enumerate(np.linspace(.07, .95, {0: 25, 1: max(4, int(L / .021)), 2: max(3, int(L / .013))}[o])):
            q2, d2 = at(p, t); s = 1 if i % 2 else -1; l = L * {0: .44, 1: .42, 2: .40}[o] * (1.08 - t) ** .8 * rng.uniform(.75, 1.2)
            if l > .006: rec(q2, rot2(d2, s * rng.uniform(.62, .9)) + np.array([0, 0, rng.uniform(-.12, .12)]), l, o + 1, rng.uniform(-.2, .1))
    rec((0, -.5, 0), (.06 if var else -.04, 1, 0), .96, 0, 0)
# ---------------------------------------------------------------- leaves
def leaf(o, d, nrm, L, W, col, fold=.25, curl=.35, shape='ell', vein=.72):
    d = norm(np.array(d, float)); s = norm(np.cross(nrm, d)); n = np.cross(d, s); I, J = 9, 6; v = []; c = []
    for i in range(I + 1):
        t = i / I; w = W * (math.sin(math.pi * min(1, t ** .82)) ** .8 if shape == 'ell' else (1 - t) ** .7 * min(1, t * 6)); 
        for j in range(-J // 2, J // 2 + 1):
            u = j / (J / 2); p = o + d * L * t + s * u * w * .5 + n * (abs(u) * w * fold - curl * L * t * t * .5); v.append(p); e = vein if j == 0 else (1 + .12 * math.sin(i * 2.6 + abs(u) * 3)); c.append(np.array(col) * (e if j else 1.45) * rng.uniform(.94, 1.06))
    m = J + 1; f = []
    for i in range(I):
        for j in range(J): a = i * m + j; f += [(a, a + 1, a + m + 1), (a, a + m + 1, a + m)]
    tri_mesh(v, f, c)
def palmate(o, d, nrm, L, col):
    for a, l in ((-1.75, .5), (-.88, .82), (0, 1), (.88, .82), (1.75, .5)):
        nn = norm(np.array(nrm, float)); dd = norm(np.array(d, float)); s = np.cross(nn, dd); leaf(o, dd * math.cos(a) + s * math.sin(a), nn, L * l, L * .36 * l, col, .08, .25, 'lance')
def broad(kind):
    main = curve((0, -.5, 0), (.05, 1, .1), .8, 14, .3, -.2, .06); tube(main, np.linspace(.007, .002, len(main)), (.10, .075, .05))
    tw = [main]
    for i, t in enumerate(np.linspace(.1, .9, 11)):
        q, d = at(main, t); s = 1 if i % 2 else -1; L = .46 * (1.05 - t) * rng.uniform(.75, 1.15) + .06
        p = curve(q, rot2(d, s * rng.uniform(.6, 1.0)) + np.array([0, 0, rng.uniform(-.5, .5)]), L, 9, -s * .3, -.3, .07); tube(p, np.linspace(.003, .0012, len(p)), (.09, .08, .045), 4); tw.append(p)
    pal = {'broadA': ((.045, .105, .022), .078, .036), 'broadB': ((.075, .150, .028), .046, .024), 'maple': ((.085, .165, .030), .062, 0)}[kind]
    for p in tw:
        L = np.linalg.norm(np.diff(p, axis=0), axis=1).sum(); n = int(L / (.018 if kind != 'broadB' else .0125))
        for k in range(n):
            t = .12 + .88 * k / max(1, n - 1); q, d = at(p, min(t, .999)); s = 1 if k % 2 else -1; dd = rot2(d, s * rng.uniform(.5, 1.1)) + np.array([0, 0, rng.uniform(-.7, .4)]); nr = norm(np.array([rng.normal(0, .45), rng.normal(0, .45), 1]))
            col = np.array(pal[0]) * rng.uniform(.65, 1.35) * np.array([rng.uniform(.85, 1.3), 1, rng.uniform(.8, 1.1)]); sz = pal[1] * rng.uniform(.7, 1.2)
            if kind == 'maple': palmate(q + norm(dd) * .025, dd, nr, sz * .8, col); tube([q, q + norm(dd) * .026], .0007, (.15, .08, .03), 3)
            else: leaf(q + norm(dd) * .006, dd, nr, sz, pal[2] * rng.uniform(.8, 1.15), col)
# ---------------------------------------------------------------- ferns
def frond(kind):
    lace = kind == 'fernA'
    main = curve((0, -.5, 0), (0, 1, 0), 1.0, 26, .12, 0, .012); tube(main, np.linspace(.0062, .0014, len(main)), (.12, .10, .035))
    n = 34 if lace else 40; col = np.array((.060, .125, .026) if lace else (.045, .110, .030))
    for i in range(n):
        t = .10 + .895 * i / n; q, d = at(main, t); prof = math.sin(math.pi * min(1, (t - .04) ** .62)) ** .75
        for s in (-1, 1):
            L = (.27 if lace else .20) * prof * rng.uniform(.93, 1.06) + .006; p = curve(q, rot2(d, s * (1.22 - .35 * t)) + np.array([0, 0, rng.uniform(-.1, .1)]), L, 9, s * .22, -.25, .012); c = col * rng.uniform(.82, 1.2) * (1 + .5 * t)
            tube(p, np.linspace(.0016, .0006, len(p)), c * 1.2, 3)
            m = max(3, int(L / (.0085 if lace else .0052)))
            for k in range(m):
                u = .04 + .95 * k / m; q2, d2 = at(p, u); l2 = (.036 if lace else .0105) * (1 - u) ** .65 * (prof * .6 + .4) + .003
                for s2 in (-1, 1): leaf(q2, rot2(d2, s2 * 1.05), (rng.normal(0, .12), rng.normal(0, .12), 1), l2, (.0095 if lace else .0062), c * rng.uniform(.85, 1.15), .15, .3, 'ell')
# ---------------------------------------------------------------- scanned plants (Poly Haven CC0) rendered as cards
def scanned(name, pick, top=False):
    bpy.ops.import_scene.gltf(filepath=os.environ['PH_MODELS'] + f'/{name}/{name}.gltf')
    obs = sorted([o for o in bpy.data.objects if o.type == 'MESH'], key=lambda o: o.name); keep = obs[pick % len(obs)]
    for o in obs:
        if o is not keep: bpy.data.objects.remove(o)
    keep.parent = None; bpy.context.view_layer.update(); return keep, top
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
TAB = {'cedarA': lambda: cedar(0), 'cedarB': lambda: cedar(1), 'cypressA': lambda: cypress(0), 'cypressB': lambda: cypress(1), 'broadA': lambda: broad('broadA'), 'broadB': lambda: broad('broadB'), 'maple': lambda: broad('maple'), 'fernA': lambda: frond('fernA'), 'fernB': lambda: frond('fernB')}
SC = {'nettle1': ('nettle_plant', 0, 0), 'nettle2': ('nettle_plant', 2, 0), 'celandine': ('celandine_01', 0, 1), 'weed': ('weed_plant_02', 0, 1), 'grass': ('grass_medium_01', 1, 0), 'shrub': ('shrub_04', 1, 0), 'periwinkle':('periwinkle_plant',1,0)}
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.type = 'ORTHO'
if cell in TAB:
    TAB[cell](); v = np.vstack(V); f = np.vstack(F); c = np.vstack(C); lo, hi = v.min(0), v.max(0); ctr = (lo + hi) / 2
    me = bpy.data.meshes.new('m'); me.from_pydata(v.tolist(), [], f.tolist()); at_ = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT'); at_.data.foreach_set('color', np.c_[c, np.ones(len(c))].astype('f').ravel()); ob = bpy.data.objects.new('o', me); sc.collection.objects.link(ob)
    w, h = hi[0] - lo[0], hi[1] - lo[1]; cam.location = (0 if 'fern' in cell else ctr[0], 0 if 'fern' in cell else ctr[1], 5); cam.data.ortho_scale = max(w, h, 1.0) * 1.02; print('EXT', cell, w, h, len(f)); src = None
else:
    ob, top = scanned(*SC[cell]); co = np.array([ob.matrix_world @ v.co for v in ob.data.vertices]); lo, hi = co.min(0), co.max(0); ctr = (lo + hi) / 2; e = hi - lo
    if top: cam.location = (ctr[0], ctr[1], hi[2] + 5); cam.data.ortho_scale = max(e[0], e[1]) * 1.02
    else: cam.location = (ctr[0], lo[1] - 5, lo[2] + max(e[0], e[2]) * .5); cam.rotation_euler = (math.pi / 2, 0, 0); cam.data.ortho_scale = max(e[0], e[2]) * 1.02
    print('EXT', cell, e, len(ob.data.polygons), [m.name for m in ob.data.materials]); src = ob.data.materials
def mat(mode, base=None):
    m = bpy.data.materials.new(mode); m.use_nodes = True; nt = m.node_tree; img = alpha = None
    if base is not None and base.use_nodes:
        for n in base.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                for l in n.inputs['Base Color'].links:
                    if l.from_node.type == 'TEX_IMAGE': img = l.from_node.image
                    else:
                        for i2 in l.from_node.inputs:
                            for l2 in i2.links:
                                if l2.from_node.type == 'TEX_IMAGE': img = l2.from_node.image
                for l in n.inputs['Alpha'].links: alpha = l.from_node.image if l.from_node.type == 'TEX_IMAGE' else (l.from_node.inputs[0].links[0].from_node.image if l.from_node.inputs[0].links and l.from_node.inputs[0].links[0].from_node.type == 'TEX_IMAGE' else None)
    nt.nodes.clear(); o = nt.nodes.new('ShaderNodeOutputMaterial'); em = nt.nodes.new('ShaderNodeEmission'); tex = None
    if img: tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img
    if mode == 'albedo':
        if tex: nt.links.new(tex.outputs['Color'], em.inputs['Color'])
        else: a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'Col'; nt.links.new(a.outputs['Color'], em.inputs['Color'])
    elif mode == 'normal':
        g = nt.nodes.new('ShaderNodeNewGeometry'); tr = nt.nodes.new('ShaderNodeVectorTransform'); tr.vector_type = 'NORMAL'; tr.convert_from = 'WORLD'; tr.convert_to = 'CAMERA'; mp = nt.nodes.new('ShaderNodeVectorMath'); mp.operation = 'MULTIPLY_ADD'; mp.inputs[1].default_value = (.5, .5, -.5); mp.inputs[2].default_value = (.5, .5, .5)
        nt.links.new(g.outputs['Normal'], tr.inputs[0]); nt.links.new(tr.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], em.inputs['Color'])
    else:
        ao = nt.nodes.new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = .12; ao.samples = 8; nt.links.new(ao.outputs['AO'], em.inputs['Color'])
    if tex and (alpha or img.depth == 32):
        t2 = tex
        if alpha and alpha is not img: t2 = nt.nodes.new('ShaderNodeTexImage'); t2.image = alpha
        mx = nt.nodes.new('ShaderNodeMixShader'); tb = nt.nodes.new('ShaderNodeBsdfTransparent'); gt = nt.nodes.new('ShaderNodeMath'); gt.operation = 'GREATER_THAN'; gt.inputs[1].default_value = .4
        nt.links.new(t2.outputs['Alpha' if (alpha is img or alpha is None) else 'Color'], gt.inputs[0]); nt.links.new(gt.outputs[0], mx.inputs[0]); nt.links.new(tb.outputs[0], mx.inputs[1]); nt.links.new(em.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], o.inputs[0])
    else: nt.links.new(em.outputs[0], o.inputs[0])
    return m
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = False; sc.cycles.max_bounces = 0; sc.cycles.transparent_max_bounces = 32; sc.render.film_transparent = True; sc.render.threads_mode = 'FIXED'; sc.render.threads = 2
sc.render.resolution_x = sc.render.resolution_y = 1024; sc.view_settings.view_transform = 'Raw'; sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.color_depth = '16'
base = [m for m in ob.data.materials] if src else [None]
for mode, spp in (('albedo', 24), ('normal', 16), ('ao', 10)):
    ob.data.materials.clear()
    for b in base: ob.data.materials.append(mat(mode, b))
    sc.cycles.samples = spp; sc.render.filepath = f'{out}/{cell}_{mode}.exr'; bpy.ops.render.render(write_still=True)
