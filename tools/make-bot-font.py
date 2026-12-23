# Draws fonts/bot.woff2: the computer player icon, a dark disc and cream robot on the robot emoji (COLR v0).
# Run: pip install fonttools brotli && python3 tools/make-bot-font.py
import os
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.colorLib.builder import buildCOLR, buildCPAL
U=1000; K=1040/32; k=.5522847
def pen():
    g=TTGlyphPen(None); return g,TransformPen(Cu2QuPen(g,1,reverse_direction=False),(K,0,0,-K,30,860))
def rr(p,x,y,w,h,r,rev=False):
    a=r*(1-k); X,Y=x+w,y+h
    segs=[('m',(x+r,y)),('l',(X-r,y)),('c',(X-a,y),(X,y+a),(X,y+r)),('l',(X,Y-r)),('c',(X,Y-a),(X-a,Y),(X-r,Y)),('l',(x+r,Y)),('c',(x+a,Y),(x,Y-a),(x,Y-r)),('l',(x,y+r)),('c',(x,y+a),(x+a,y),(x+r,y))]
    if rev:
        pts=[]; cur=segs[0][1]; out=[]
        for s in segs[1:]:
            out.append((s[0],cur)+s[1:]); cur=s[-1]
        p.moveTo(cur)
        for s in reversed(out):
            if s[0]=='l': p.lineTo(s[1])
            else: p.curveTo(s[3],s[2],s[1])
    else:
        p.moveTo(segs[0][1])
        for s in segs[1:]: p.lineTo(s[1]) if s[0]=='l' else p.curveTo(*s[1:])
    p.closePath()
circ=lambda p,x,y,r:rr(p,x-r,y-r,2*r,2*r,r)
g0,p0=pen(); circ(p0,16,16,15.6)
g1,p1=pen(); rr(p1,6.4,8.9,19.2,15.7,5.6); rr(p1,8.6,11.1,14.8,11.3,3.4,True)
circ(p1,12.7,16.7,1.9); circ(p1,19.3,16.7,1.9); circ(p1,16,5.6,1.8); rr(p1,14.9,6,2.2,3.4,.6); rr(p1,3.4,13.9,2.2,6.2,1.1); rr(p1,26.4,13.9,2.2,6.2,1.1)
e=TTGlyphPen(None).glyph()
fb=FontBuilder(U,isTTF=True); fb.setupGlyphOrder(['.notdef','bot','disc','face']); fb.setupCharacterMap({0x1F916:'bot'})
disc=g0.glyph(); face=g1.glyph(); gb,pb=pen(); circ(pb,16,16,15.6)
fb.setupGlyf({'.notdef':e,'bot':gb.glyph(),'disc':disc,'face':face})
gt=fb.font['glyf']; fb.setupHorizontalMetrics({n:(1100,getattr(gt[n],'xMin',0) or 0) for n in ['.notdef','bot','disc','face']}); fb.setupHorizontalHeader(ascent=900,descent=-200)
fb.setupNameTable({'familyName':'Card Room Bot','styleName':'Regular'}); fb.setupOS2(sTypoAscender=900,sTypoDescender=-200,usWinAscent=900,usWinDescent=200); fb.setupPost()
f=fb.font; f['COLR']=buildCOLR({'bot':[('disc',0),('face',1)]},version=0); f['CPAL']=buildCPAL([[(0x1F/255,0x1A/255,0x17/255,1),(0xF8/255,0xEF/255,0xDD/255,1)]])
f.flavor='woff2'; f.save(os.path.join(os.path.dirname(__file__), '..', 'fonts', 'bot.woff2'))
