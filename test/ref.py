# Referencia: supernotelib renderiza páginas (sin plantilla / con plantilla) y títulos a .gray
import sys, numpy as np, supernotelib as sn
from supernotelib.converter import ImageConverter, build_visibility_overlay, VisibilityOverlay
from supernotelib import decoder, color
nb=sn.load_notebook(sys.argv[1]); out=sys.argv[2]
ic=ImageConverter(nb)
for keep in (False, True):
    vo=build_visibility_overlay(background=VisibilityOverlay.DEFAULT if keep else VisibilityOverlay.INVISIBLE)
    for i in [0,1,4,38,46,87]:
        img=ic.convert(i, visibility_overlay=vo)
        a=np.asarray(img.convert('RGBA'))
        g=a[...,0].copy(); g[a[...,3]==0]=255
        g.tofile(f'{out}/p{i}_{int(keep)}.gray')
dec=decoder.RattaRleX2Decoder() if nb.supports_highres_grayscale() else decoder.RattaRleDecoder()
for k,t in enumerate(nb.get_titles()[:10]):
    x,y,w,h=map(int,t.metadata['TITLERECTORI'].split(','))
    d,s,b=dec.decode(t.get_content(),w,h,palette=color.DEFAULT_COLORPALETTE)
    g=np.frombuffer(d,np.uint8).copy(); g.tofile(f'{out}/t{k}.gray')
print(nb.get_metadata().signature if hasattr(nb.get_metadata(),'signature') else '', nb.signature)
