from functools import lru_cache

import skia

FONT=skia.Typeface.MakeFromName("DejaVu Sans",skia.FontStyle.Bold()) or skia.Typeface.MakeDefault()


@lru_cache(maxsize=512)
def rgb(h):
    return skia.Color(int(h[0:2],16),int(h[2:4],16),int(h[4:6],16))
def paint(h,alpha=255,stroke=0):
    p=skia.Paint(Color=rgb(h),AntiAlias=True);p.setAlpha(int(max(0,min(255,alpha))))
    if stroke:p.setStyle(skia.Paint.kStroke_Style);p.setStrokeWidth(stroke)
    return p
def disc(c,x,y,r,h,a=255):c.drawCircle(x,y,max(0,r),paint(h,a))
def ring(c,x,y,r,h,a=255,w=2):c.drawCircle(x,y,r,paint(h,a,w))
def rect(c,x,y,w,h,col,a=255):c.drawRect(skia.Rect.MakeXYWH(x,y,w,h),paint(col,a))
def line(c,x,y,X,Y,h,a=255,w=2):c.drawLine(x,y,X,Y,paint(h,a,w))
def ellipse(c,x,y,rx,ry,col,a=255,w=0):
    c.drawOval(skia.Rect.MakeXYWH(x-rx,y-ry,2*rx,2*ry),paint(col,a,w))
def glow(c,x,y,r,col,alpha=255):
    p=skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeRadial((x,y),r,[rgb(col),skia.ColorTRANSPARENT]));p.setAlpha(int(max(0, min(255, alpha))))
    c.drawCircle(x,y,r,p)
def text(c,s,x,y,size,col="FFFFFF",width=650):
    font=skia.Font(FONT,size)
    measured=font.measureText(s)
    if measured>width:font.setSize(size*width/measured)
    c.drawString(s,x-font.measureText(s)/2,y,font,paint(col))
def wrap(s,maxchars=22):
    out=[]; cur=""
    for w in s.split():
        if cur and len(cur)+len(w)+1>maxchars:out.append(cur);cur=w
        else:cur=(cur+" "+w).strip()
    if cur:out.append(cur)
    return out[:4]
