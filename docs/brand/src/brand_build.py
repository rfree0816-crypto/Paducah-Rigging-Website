import sys, os, json
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from brand_lib import *

OUT=os.path.join(HERE,'..','svg')
PAL={
 'primary':{'bg':WHITE,'ink':NAVY,'acc':ORANGE,'acctext':OINK,'sub':STEEL,'paper':WHITE},
 'reverse':{'bg':NAVY,'ink':WHITE,'acc':ORANGE,'acctext':ORANGE,'sub':'#C9D6E3','paper':NAVY},
 'mono':   {'bg':WHITE,'ink':BLACK,'acc':BLACK,'acctext':BLACK,'sub':BLACK,'paper':WHITE},
}
def svg(w,h,body,title):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" width="{w:.0f}" height="{h:.0f}" role="img" aria-label="{title}"><title>{title}</title>{body}</svg>'

# ---------- marks (100x100 boxes) ----------
def shackle(p, x=0, y=0, s=1.0):
    """anchor (bow) shackle: wide bow, two ears, pin through the ears with a head and a nut"""
    ink,acc=p['ink'],p['acc']
    return (f'<g transform="translate({x},{y}) scale({s})">'
      f'<path d="M34 33 C 18 48, 17 86, 50 86 C 83 86, 82 48, 66 33" fill="none" stroke="{ink}" stroke-width="12" stroke-linecap="butt"/>'
      f'<circle cx="34" cy="27" r="10" fill="{ink}"/><circle cx="66" cy="27" r="10" fill="{ink}"/>'
      f'<rect x="16" y="23.5" width="68" height="7" rx="1.5" fill="{acc}"/>'
      f'<rect x="8" y="18" width="10" height="18" rx="2" fill="{acc}"/>'
      f'<rect x="83" y="20" width="9" height="14" rx="1.5" fill="{acc}"/>'
      f'</g>')

def hook(p, x=0, y=0, s=1.0, latch=True):
    """crane hook as one filled shape: eye, shank, thick bowl, pointed tip, spring latch across the throat"""
    ink,acc=p['ink'],p['acc']
    body=('M48 34 V54 A12 12 0 0 1 24 54 L24 45 L13 36 L10 58 '
          'A26 26 0 0 0 62 58 V34 Z')
    return (f'<g transform="translate({x},{y}) scale({s})">'
      f'<circle cx="55" cy="13" r="8.5" fill="none" stroke="{ink}" stroke-width="6"/>'
      f'<rect x="47" y="20" width="16" height="15" rx="1.5" fill="{ink}"/>'
      f'<path d="{body}" fill="{acc}"/>'
      + (f'<path d="M47 39 L15 38" stroke="{ink}" stroke-width="3.6" stroke-linecap="round"/>' if latch else '') +
      f'</g>')

_lid=[0]
def links(p, x=0, y=0, s=1.0):
    """two stadium links, truly interlocked: B over A at the bottom crossing, A over B at the top"""
    ink,acc=p['ink'],p['acc']
    _lid[0]+=1; cid=f'lk{_lid[0]}'
    A=f'<rect x="6" y="30" width="54" height="34" rx="17" fill="none" stroke="{ink}" stroke-width="10"/>'
    B=f'<rect x="40" y="36" width="54" height="34" rx="17" fill="none" stroke="{acc}" stroke-width="10"/>'
    return (f'<g transform="translate({x},{y}) scale({s})"><defs><clipPath id="{cid}"><circle cx="56" cy="36" r="9"/></clipPath></defs>'
            f'{A}{B}<g clip-path="url(#{cid})">{A}</g></g>')

def pr(p, size, x, y, ink=None, acc=None):
    """PR monogram: P in ink, R in accent, tight. returns (svg, width)"""
    ink=ink or p['ink']; acc=acc or p['acc']
    wp=ARCH.width('P',size)
    return (T(ARCH,'P',size,x,y,ink)+T(ARCH,'R',size,x+wp-size*0.04,y,acc), wp+ARCH.width('R',size)-size*0.04)

# ---------- concepts ----------
def c1(v):   # Shackle mark, stacked wordmark
    p=PAL[v]; s=56; x0=128
    w=max(ARCH.width('PHAT',s),ARCH.width('RIGGING',s))
    body=shackle(p,0,6,1.08)+T(ARCH,'PHAT',s,x0,52,p['ink'])+T(ARCH,'RIGGING',s,x0,108,p['acctext'])
    return svg(x0+w+4,116,body,'Phat Rigging — shackle mark')
def c1m(v): p=PAL[v]; return svg(100,100,shackle(p,0,3),'Phat Rigging shackle mark')

def c2(v):   # Load tag
    p=PAL[v]; s=50; ms=17
    wt=ARCH.width('PHAT RIGGING',s); W=wt+130; H=118
    tagfill = NAVY if v!='reverse' else WHITE
    tagink  = WHITE if v!='reverse' else NAVY
    if v=='mono': tagfill=BLACK; tagink=WHITE
    acc = ORANGE if v!='mono' else WHITE
    d=f'M14 0 H{W-14} L{W} 14 V{H-14} L{W-14} {H} H14 L0 {H-14} V14 Z'
    body=(f'<path d="{d}" fill="{tagfill}"/>'
          f'<circle cx="44" cy="{H/2}" r="15" fill="{p["bg"] if v!="mono" else WHITE}"/>'
          f'<circle cx="44" cy="{H/2}" r="15" fill="none" stroke="{acc}" stroke-width="5"/>'
          f'<rect x="78" y="18" width="4" height="{H-36}" fill="{acc}"/>'
          + T(ARCH,'PHAT RIGGING',s,100,66,tagink)
          + T(MONO,'PADUCAH, KENTUCKY',ms,102,96,acc,track=2.2))
    return svg(W,H,body,'Phat Rigging — load tag')
def c2m(v):
    p=PAL[v]; tagfill = NAVY if v!='reverse' else WHITE; tagink= WHITE if v!='reverse' else NAVY
    if v=='mono': tagfill=BLACK; tagink=WHITE
    acc = ORANGE if v!='mono' else WHITE
    m,w=pr(p,50,0,0,tagink,acc)
    x=(100-w)/2
    m,w=pr(p,50,x,68,tagink,acc)
    return svg(100,100,f'<path d="M12 0 H88 L100 12 V88 L88 100 H12 L0 88 V12 Z" fill="{tagfill}"/>{m}','Phat Rigging tag mark')

def c3(v):   # Hook + single-line wordmark
    p=PAL[v]; s=58; x0=118
    w=ARCH.width('PHAT',s); w2=ARCH.width('RIGGING',s); gap=16
    body=(hook(p,0,2,1.0)+T(ARCH,'PHAT',s,x0,72,p['ink'])+T(ARCH,'RIGGING',s,x0+w+gap,72,p['acctext'])
          + T(MONO,'RIGGING SUPPLY · PADUCAH, KY',16,x0+2,100,p['sub'],track=2.4))
    W=x0+max(w+gap+w2, MONO.width('RIGGING SUPPLY · PADUCAH, KY',16,2.4))+4
    return svg(W,106,body,'Phat Rigging — hook mark')
def c3m(v): p=PAL[v]; return svg(100,100,hook(p,14,4,1.0),'Phat Rigging hook mark')

def c4(v):   # Seal
    p=PAL[v]; R=100; cx=cy=R
    ring = NAVY if v=='primary' else (WHITE if v=='reverse' else BLACK)
    rtext= WHITE if v!='reverse' else NAVY
    inner= WHITE if v!='reverse' else NAVY
    acc  = ORANGE if v!='mono' else BLACK
    top=on_arc(ARCH,'PHAT RIGGING',22,cx,cy,70,0,track=2.2)
    bot=on_arc(MONO,'PADUCAH · KENTUCKY',14,cx,cy,86,180,track=2.4,bottom=True)
    dots=''.join(f'<circle cx="{cx+78*math.sin(math.radians(a)):.2f}" cy="{cy-78*math.cos(math.radians(a)):.2f}" r="3.2" fill="{acc}"/>' for a in (-90,90))
    sh = shackle({'ink':NAVY if v!='reverse' else WHITE,'acc':acc}, cx-36, cy-38, 0.72) if v!='mono' else shackle({'ink':BLACK,'acc':BLACK}, cx-36, cy-38, 0.72)
    body=(f'<circle cx="{cx}" cy="{cy}" r="98" fill="{ring}"/>'
          f'<circle cx="{cx}" cy="{cy}" r="62" fill="{inner}"/>'
          f'<circle cx="{cx}" cy="{cy}" r="56" fill="none" stroke="{acc}" stroke-width="2.5"/>'
          f'<path d="{top}" fill="{rtext}"/><path d="{bot}" fill="{rtext}"/>{dots}{sh}')
    return svg(200,200,body,'Phat Rigging — seal')
def c4m(v):
    p=PAL[v]; ring = NAVY if v=='primary' else (WHITE if v=='reverse' else BLACK); acc=ORANGE if v!='mono' else WHITE
    ink= WHITE if v!='reverse' else NAVY
    m,w=pr(p,52,0,0,ink,acc); m,w=pr(p,52,(100-w)/2,69,ink,acc)
    return svg(100,100,f'<circle cx="50" cy="50" r="50" fill="{ring}"/>{m}','Phat Rigging seal mark')

def c5(v):   # Interlocked links
    p=PAL[v]; s=54; x0=122
    wt=ARCH.width('PHAT RIGGING',s)
    body=(links(p,0,4,1.08)+T(ARCH,'PHAT RIGGING',s,x0,66,p['ink'])
          + f'<rect x="{x0}" y="78" width="{wt:.1f}" height="3" fill="{p["acc"]}"/>'
          + T(MONO,'SLINGS · CHAIN · HOISTS · HARDWARE',15,x0,104,p['sub'],track=2.1))
    W=x0+max(wt,MONO.width('SLINGS · CHAIN · HOISTS · HARDWARE',15,2.1))+4
    return svg(W,110,body,'Phat Rigging — chain links')
def c5m(v): p=PAL[v]; return svg(100,100,links(p,0,0,1.0),'Phat Rigging link mark')

def c6(v):   # Hazard stencil bar
    p=PAL[v]; s=66
    wt=ARCH.width('PHAT RIGGING',s); W=wt+8; H=128
    stripe_ink = NAVY if v=='primary' else (WHITE if v=='reverse' else BLACK)
    acc = ORANGE if v!='mono' else WHITE
    bar_y=86; bar_h=20; bw=W*0.62
    pid=f'hz{v}'
    stripes=(f'<defs><pattern id="{pid}" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
             f'<rect width="20" height="20" fill="{stripe_ink}"/><rect width="10" height="20" fill="{acc}"/></pattern></defs>')
    if v=='mono':
        stripes=(f'<defs><pattern id="{pid}" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
                 f'<rect width="20" height="20" fill="{BLACK}"/><rect width="10" height="20" fill="{WHITE}"/></pattern></defs>')
    body=(stripes+T(ARCH,'PHAT RIGGING',s,2,64,p['ink'])
          + f'<rect x="2" y="{bar_y}" width="{bw:.1f}" height="{bar_h}" fill="url(#{pid})"/>'
          + T(MONO,'PADUCAH, KY',17,bw+18,bar_y+16,p['sub'],track=2.4))
    return svg(W,H-8,body,'Phat Rigging — hazard bar')
def c6m(v):
    p=PAL[v]; bg = NAVY if v!='reverse' else WHITE; ink = WHITE if v!='reverse' else NAVY
    if v=='mono': bg=BLACK; ink=WHITE
    acc = ORANGE if v!='mono' else WHITE
    m,w=pr(p,50,0,0,ink,ink); m,w=pr(p,50,(100-w)/2,58,ink,ink)
    pid=f'hzm{v}'
    return svg(100,100,(f'<defs><clipPath id="c{pid}"><rect width="100" height="100" rx="10"/></clipPath>'
        f'<pattern id="{pid}" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="16" height="16" fill="{bg}"/><rect width="8" height="16" fill="{acc}"/></pattern></defs>'
        f'<g clip-path="url(#c{pid})"><rect width="100" height="100" fill="{bg}"/><rect y="74" width="100" height="26" fill="url(#{pid})"/></g>{m}'),'Phat Rigging hazard mark')

CONCEPTS=[
 ('1','Shackle', c1,c1m, 'An anchor shackle as the mark: the part every rigger knows on sight, in your navy with an orange pin. Two-line wordmark so it stacks neatly on a truck door or shirt.'),
 ('2','Load tag', c2,c2m,'The whole name sits on a sling ID tag, grommet hole and all. Reads as "certified, inspected, tagged" — strong on labels, invoices and packing slips.'),
 ('3','Crane hook', c3,c3m,'An orange crane hook with its safety latch beside a one-line wordmark. The most "lifting" of the six; the hook alone makes a clean app icon.'),
 ('4','Seal', c4,c4m,'A round shop seal with the shackle in the middle and Paducah, Kentucky on the ring. Feels established and local — good for stickers, hats and mill-cert stamps.'),
 ('5','Chain links', c5,c5m,'Two interlocked links, navy into orange: two things held together. The quietest option, with a product-line line underneath.'),
 ('6','Hazard bar', c6,c6m,'Big, blunt wordmark with a safety-stripe bar under it, like stencil on a beam. Loudest on a sign or banner; the stripe tile works as the favicon.'),
]
meta=[]
for cid,name,f,fm,blurb in CONCEPTS:
    for v in ('primary','reverse','mono'):
        open(f'{OUT}/concept-{cid}-{v}.svg','w').write(f(v))
        open(f'{OUT}/concept-{cid}-mark-{v}.svg','w').write(fm(v))
    meta.append({'id':cid,'name':name,'blurb':blurb})
_cj=os.path.join(HERE,'..','concepts.json')
try:
    _old={c['id']:c for c in json.load(open(_cj))}
    for m in meta:
        if 'bar_note' in _old.get(m['id'],{}): m['bar_note']=_old[m['id']]['bar_note']
except FileNotFoundError: pass
json.dump(meta,open(_cj,'w'),indent=1)
print(sorted(os.listdir(OUT))[:6], len(os.listdir(OUT)))
