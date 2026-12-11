#!/usr/bin/env python3
"""Genera src/fontdata.js: anchos de las fuentes estándar del PDF y las fuentes CMU
(estilo LaTeX) incrustables. Requiere: pip install fonttools pymupdf.
Las fuentes CMU se toman del paquete @fontsource/cmu-serif (OFL 1.1), recortadas a WinAnsi."""
import base64, json, sys, pathlib
import pymupdf
from fontTools.ttLib import TTFont

root = pathlib.Path(__file__).resolve().parent.parent
fonts = root / 'src' / 'fonts'

def cp1252(code):
    try: return bytes([code]).decode('cp1252')
    except UnicodeDecodeError: return None

std = {}
for name, fn in [('Helvetica-Bold','hebo'),('Helvetica','helv'),('Times-Bold','tibo'),('Times-Roman','tiro'),('Courier-Bold','cobo'),('Courier','cour')]:
    std[name] = [round(pymupdf.get_text_length(cp1252(c) or '?', fontname=fn, fontsize=1000)) for c in range(32,256)]

embed = {}
for key in ['CMU-Roman','CMU-Bold','CMU-Italic']:
    f = TTFont(fonts / f'{key}.otf')
    cmap = f.getBestCmap(); hmtx = f['hmtx']; upm = f['head'].unitsPerEm
    w = []
    for c in range(32,256):
        ch = cp1252(c); g = cmap.get(ord(ch)) if ch else None
        w.append(round(hmtx[g][0]*1000/upm) if g else 0)
    std[key] = w
    top = f['CFF '].cff.topDictIndex[0]
    italic = f['post'].italicAngle
    embed[key] = {
        'cff': base64.b64encode((fonts / f'{key}.cff').read_bytes()).decode(),
        'bbox': [round(v) for v in top.FontBBox], 'italicAngle': round(italic, 2),
        'ascent': f['hhea'].ascent, 'descent': f['hhea'].descent,
        'capHeight': getattr(f['OS/2'], 'sCapHeight', 680) or 680,
        'flags': 34 + (64 if italic else 0),  # Serif + Nonsymbolic (+ Italic)
        'stemV': 120 if 'Bold' in key else 80,
    }

extra = {}
for b in range(0x80, 0xa0):
    ch = cp1252(b)
    if ch: extra[ord(ch)] = b

out = ['// Generado por tools/gen_fonts.py — no editar a mano.',
       '// Anchos (1/1000 em) para los códigos WinAnsi 32..255.',
       'export const FONT_WIDTHS = ' + json.dumps(std) + ';',
       'export const HEBO_WIDTHS = FONT_WIDTHS["Helvetica-Bold"];',
       'export const CP1252_EXTRA = ' + json.dumps(extra) + ';',
       '// Fuentes CMU Serif (estilo LaTeX, OFL 1.1) en CFF, recortadas a WinAnsi.',
       'export const EMBED_FONTS = ' + json.dumps(embed) + ';', '']
(root / 'src' / 'fontdata.js').write_text('\n'.join(out))
print('fontdata.js', sum(len(x) for x in out) // 1024, 'KB')
