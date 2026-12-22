#!/usr/bin/env python3
"""Subsets Noto Serif/Sans (SIL OFL 1.1) to the glyphs used by the UI and the in-world signs.
usage: subset_fonts.py <dir with unpacked @fontsource/noto-serif-tc, noto-sans-tc, noto-serif-jp packages>"""
import sys, os, glob, re
from fontTools import subset; from fontTools.ttLib import TTFont
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); IN = sys.argv[1]; OUT = f'{R}/public/assets/font'; os.makedirs(OUT, exist_ok=True)
text = ''.join(open(f, encoding='utf8').read() for f in glob.glob(f'{R}/src/**/*.ts', recursive=True) + [f'{R}/index.html']); chars = {ord(c) for c in text if ord(c) > 0x2000} | set(range(0x20, 0x7f)) | set(range(0xa0, 0x100)) | {0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014, 0x2026, 0x2190, 0x2192}
SRC = lambda p, f: glob.glob(f'{IN}/*{p}*/package/files/{f}')[0]
JOBS = [('Shenmu Serif', 700, 'serif700', [SRC('noto-serif-tc', 'noto-serif-tc-latin-700-normal.woff2'), SRC('noto-serif-tc', 'noto-serif-tc-chinese-traditional-700-normal.woff2'), SRC('noto-serif-jp', 'noto-serif-jp-japanese-700-normal.woff2')]),
        ('Shenmu Sans', 400, 'sans400', [SRC('noto-sans-tc', 'noto-sans-tc-latin-400-normal.woff2'), SRC('noto-sans-tc', 'noto-sans-tc-chinese-traditional-400-normal.woff2')]), ('Shenmu Sans', 700, 'sans700', [SRC('noto-sans-tc', 'noto-sans-tc-latin-700-normal.woff2'), SRC('noto-sans-tc', 'noto-sans-tc-chinese-traditional-700-normal.woff2')])]
css = ''
for fam, w, name, srcs in JOBS:
    left = set(chars)
    for i, s in enumerate(srcs):
        f = TTFont(s); have = set(f.getBestCmap()) & left; left -= have
        if not have: continue
        o = subset.Options(); o.flavor = 'woff2'; o.layout_features = ['kern', 'vert', 'vrt2', 'palt', 'halt', 'liga']; o.hinting = False; o.notdef_outline = True; sb = subset.Subsetter(o); sb.populate(unicodes=have); sb.subset(f); p = f'{OUT}/{name}{"abc"[i]}.woff2'; subset.save_font(f, p, o)
        rng = []; 
        for c in sorted(have):
            if rng and rng[-1][1] == c - 1: rng[-1][1] = c
            else: rng.append([c, c])
        css += f"@font-face{{font-family:'{fam}';font-weight:{w};font-display:swap;src:url('./assets/font/{name}{'abc'[i]}.woff2') format('woff2');unicode-range:{','.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in rng)}}}\n"
        print(name, i, len(have), os.path.getsize(p) // 1024, 'KB')
    print(name, 'uncovered:', ''.join(chr(c) for c in sorted(left))[:80])
open(f'{OUT}/fonts.css', 'w').write(css.replace("./assets/font/", './'))
