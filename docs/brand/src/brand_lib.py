import math, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

FD=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','public','fonts')+os.sep
class Font:
    def __init__(s, fn):
        s.f=TTFont(FD+fn); s.gs=s.f.getGlyphSet(); s.cmap=s.f.getBestCmap()
        s.upm=s.f['head'].unitsPerEm; s.hm=s.f['hmtx']
        os2=s.f['OS/2']; s.cap=getattr(os2,'sCapHeight',0) or int(s.upm*0.7)
        s.kern={}
        if 'kern' in s.f:
            for t in s.f['kern'].kernTables: s.kern.update(t.kernTable)
    def width(s, text, size, track=0):
        sc=size/s.upm; w=0; prev=None
        for ch in text:
            g=s.cmap.get(ord(ch))
            if g is None: continue
            if prev: w+=s.kern.get((prev,g),0)*sc
            w+=s.hm[g][0]*sc+track; prev=g
        return w-track
    def capH(s,size): return s.cap*size/s.upm
    def path(s, text, size, x=0, y=0, track=0):
        sc=size/s.upm; pen=SVGPathPen(s.gs); cx=x; prev=None
        for ch in text:
            g=s.cmap.get(ord(ch))
            if g is None: continue
            if prev: cx+=s.kern.get((prev,g),0)*sc
            s.gs[g].draw(TransformPen(pen,(sc,0,0,-sc,cx,y))); cx+=s.hm[g][0]*sc+track; prev=g
        return pen.getCommands()
    def path_on_circle(s, text, size, cx, cy, r, start_deg, track=0, inside=False):
        """glyphs set along a circle, reading clockwise, baseline on radius r"""
        sc=size/s.upm; pen=SVGPathPen(s.gs); a=math.radians(start_deg)
        for ch in text:
            g=s.cmap.get(ord(ch))
            if g is None: continue
            adv=s.hm[g][0]*sc
            mid=a+(adv/2)/r
            px=cx+r*math.sin(mid); py=cy-r*math.cos(mid)
            ang=mid
            ca,sa=math.cos(ang),math.sin(ang)
            # local glyph coords: x along tangent, y up = outward normal
            # place glyph centred on its advance
            ox=-adv/2
            m=(sc*ca, sc*sa, sc*sa, -sc*ca, px+ox*ca, py+ox*sa)
            s.gs[g].draw(TransformPen(pen,m))
            a+= (adv+track)/r
        return pen.getCommands()
    def arc_len(s,text,size,track=0): return s.width(text,size,track)

ARCH=Font('archivo-black-400.woff2')
MONO=Font('ibm-plex-mono-600.woff2')
MONO5=Font('ibm-plex-mono-500.woff2')
SANS=Font('ibm-plex-sans-700.woff2')

NAVY='#0B2545'; ORANGE='#F5813A'; OINK='#C2560F'; STEEL='#4A5568'; WHITE='#FFFFFF'; BLACK='#111111'

def on_arc(font, text, size, cx, cy, r, center_deg, track=0, bottom=False):
    """Set text centred on center_deg (0 = top, clockwise). Top text reads clockwise, caps outward;
    bottom text reads left-to-right along the bottom, caps inward. Baseline sits on radius r."""
    sc=size/font.upm
    advs=[]
    for ch in text:
        g=font.cmap.get(ord(ch))
        if g is not None: advs.append((g,font.hm[g][0]*sc))
    L=sum(a for _,a in advs)+track*(len(advs)-1)
    pen=SVGPathPen(font.gs)
    th=math.radians(center_deg) + (-1 if not bottom else 1)*(L/2)/r
    for g,adv in advs:
        step=adv/r
        mid=th+(step/2 if not bottom else -step/2)
        px=cx+r*math.sin(mid); py=cy-r*math.cos(mid)
        if not bottom:
            t=(math.cos(mid),math.sin(mid)); u=(math.sin(mid),-math.cos(mid))
        else:
            t=(-math.cos(mid),-math.sin(mid)); u=(-math.sin(mid),math.cos(mid))
        ox=-adv/2
        e=px+ox*t[0]; f=py+ox*t[1]
        font.gs[g].draw(TransformPen(pen,(sc*t[0],sc*t[1],sc*u[0],sc*u[1],e,f)))
        th += ((step+track/r) if not bottom else -(step+track/r))
    return pen.getCommands()

def T(font,text,size,x,y,fill,track=0):
    return f'<path d="{font.path(text,size,x,y,track)}" fill="{fill}"/>'
