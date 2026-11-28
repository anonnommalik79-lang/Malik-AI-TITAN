"""Bounded CPU-only Skia renderer. Inputs are data, never executable code."""
import argparse
import json
import math
import random
import subprocess
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import skia

W, H, FPS = 540, 960, 24
FONT_PATH = Path(__file__).resolve().parents[1] / "assets/fonts/DejaVuSans-Bold.ttf"
THEMES = {"blackhole", "magnetar", "neutron", "football"}
TAU = math.tau
FACE = skia.Typeface.MakeFromFile(str(FONT_PATH))
if FACE is None:
    raise RuntimeError("Bundled video font unavailable")

def paint(color, stroke=0):
    p = skia.Paint(AntiAlias=True, Color=skia.ColorSetARGB(*color))
    if stroke:
        p.setStyle(skia.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
    return p

def rgb(r, g, b, a=255):
    return (a, r, g, b)

def circle(c, x, y, r, color):
    c.drawCircle(x, y, max(0.1, r), paint(color))

def oval(c, x, y, rx, ry, color, stroke=0):
    c.drawOval(skia.Rect.MakeLTRB(x-rx, y-ry, x+rx, y+ry), paint(color, stroke))

def line(c, x1, y1, x2, y2, color, width=2):
    c.drawLine(x1, y1, x2, y2, paint(color, width))

def rect(c, x, y, w, h, color, stroke=0):
    c.drawRect(skia.Rect.MakeXYWH(x, y, w, h), paint(color, stroke))

def text(c, label, y, size, color=rgb(255,255,255)):
    f = skia.Font(FACE, size)
    while f.measureText(label) > W-44 and size > 12:
        size -= 1
        f.setSize(size)
    x = (W-f.measureText(label))/2
    c.drawString(label, x, y, f, paint(rgb(0,0,0), 5))
    c.drawString(label, x, y, f, paint(color))

def glow(c, x, y, r, col):
    for j in range(10,0,-1):
        circle(c,x,y,r*(1+j*0.11),rgb(*col, a=7))

def sphere(c,x,y,r,col):
    glow(c,x,y,r,col)
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeRadial((x-r*.25,y-r*.32),r*1.25,
        [skia.ColorWHITE,skia.Color(*col),skia.ColorBLACK],[0,.42,1]))
    c.drawCircle(x,y,r,p)

def earth(c,x,y,r,t):
    sphere(c,x,y,r,(33,110,224))
    c.save()
    c.clipPath(skia.Path().addCircle(x,y,r))
    for k in range(5):
        a=t*.45+k*1.3
        oval(c,x+math.sin(a)*r*.66,y+math.cos(a*2)*r*.55,r*.25,r*.16,rgb(87,185,107))
    c.restore()
    for dx in (-.28,.28):
        oval(c,x+dx*r,y-r*.12,r*.25,r*.32,rgb(255,255,255))
        circle(c,x+dx*r-r*.08,y-r*.08,r*.11,rgb(7,12,24))
    oval(c,x,y+r*.4,r*.16,r*.12,rgb(7,12,24))

rng=random.Random(618)
STARS=[(rng.randrange(W),rng.randrange(H),rng.uniform(.5,2.3),rng.random()*TAU) for _ in range(260)]
DUST=[(rng.uniform(.2,1),rng.random()*TAU,rng.uniform(.8,3)) for _ in range(330)]

def space(c,theme,t,p,stage):
    c.clear(skia.Color(5,8,25))
    for x,y,r,a in STARS:
        v=int(125+100*(.5+.5*math.sin(t*1.5+a)))
        circle(c,(x+t*10*r)%W,(y+t*5)%H,r,rgb(v,v,255))
    col=(255,139,49) if theme=="blackhole" else (144,100,255) if theme=="magnetar" else (85,181,255)
    x=270+math.sin(t*1.3)*14
    y=408+math.cos(t*.9)*13
    r=104+15*math.sin(t*.8)+stage*13
    if theme=="blackhole":
        glow(c,x,y,r*1.5,col)
        for a0,b0,s in DUST:
            a=b0+t*(.65+a0)
            radius=r*(1.2+a0*1.2)
            xx=x+radius*math.cos(a)
            yy=y+radius*.32*math.sin(a)
            circle(c,xx,yy,s,rgb(255,int(90+110*a0),60,220))
        for j in range(5):
            oval(c,x,y,r*(1.19+j*.09),r*(.35+j*.03),rgb(255,171,79,80),2)
        circle(c,x,y,r,rgb(1,2,8))
        oval(c,x,y,r,r,rgb(255,186,95),3)
        for a0,b0,s in DUST[::2]:
            a=b0+t*(.65+a0)
            if math.sin(a)>0:
                radius=r*(1.2+a0*1.2)
                circle(c,x+radius*math.cos(a),y+radius*.32*math.sin(a),s,rgb(255,205,116))
    else:
        sphere(c,x,y,r,col)
        c.save()
        c.translate(x,y)
        c.rotate(t*25)
        for j in range(8):
            c.save()
            c.rotate(j*22.5)
            oval(c,0,0,r*(1.4+j*.08),r*.62,rgb(*col,a=42),8)
            oval(c,0,0,r*(1.4+j*.08),r*.62,rgb(180,205,255,180),1.5)
            c.restore()
        if theme=="neutron":
            line(c,-r*2.4,0,r*2.4,0,rgb(105,205,255,160),8)
        c.restore()
    if stage<2:
        earth(c,390-stage*20,680-stage*65,49-stage*4,t)
    else:
        u=min(1,max(0,(p-.67)/.24))
        ex,ey=390+(x-390)*u,650+(y-650)*u
        if u<.93:
            earth(c,ex,ey,43*(1-u)+4,t)
        for j in range(26):
            a=j*TAU/26+t
            radius=140*u+18*math.sin(j+t)
            circle(c,x+math.cos(a)*radius,y+math.sin(a)*radius,2,rgb(*col,a=int(170*(1-u)+25)))

def player(c,x,y,scale,t,jersey):
    s=scale
    circle(c,x,y-38*s,12*s,rgb(236,184,145))
    rect(c,x-15*s,y-24*s,30*s,35*s,jersey)
    q=math.sin(t*8)*18*s
    line(c,x-10*s,y+10*s,x-16*s+q,y+40*s,rgb(231,239,248),7*s)
    line(c,x+10*s,y+10*s,x+16*s-q,y+40*s,rgb(231,239,248),7*s)
    line(c,x-15*s,y-20*s,x-30*s,y+q*.25,rgb(236,184,145),6*s)
    line(c,x+15*s,y-20*s,x+30*s,y-q*.25,rgb(236,184,145),6*s)

def football(c,t,p,stage):
    c.clear(skia.Color(10,20,38))
    for k in range(8):
        for j in range(34):
            circle(c,j*17+(k%2)*6,238+k*14,3,rgb(140+(j%3)*40,168,190))
    rect(c,0,370,W,H-370,rgb(25,105,66))
    for k in range(7):
        if k%2==0: rect(c,0,370+k*80,W,80,rgb(29,121,73))
    for k in range(6):
        line(c,270+(k-2.5)*54,370,270+(k-2.5)*220,960,rgb(187,230,197,105),2)
    rect(c,112,326,316,220,rgb(221,237,245),5)
    for k in range(1,12):
        line(c,112+k*26,328,112+k*26,546,rgb(220,240,250,70))
    for k in range(1,8):
        line(c,112,326+k*28,428,326+k*28,rgb(220,240,250,70))
    player(c,270+80*math.sin(t*2),466,.8,t,rgb(248,169,42))
    if stage==0:
        player(c,126+140*p,695,1.35,t,rgb(48,124,245))
        bx,by=300,720
    elif stage==1:
        u=(p-1/3)*3
        bx=300+90*math.sin(u*math.pi/2); by=720-315*u-110*math.sin(math.pi*u)
        for k in range(9):
            circle(c,bx-k*6,by+k*13,6+k*.3,rgb(241,244,255,100-k*10))
    else:
        bx,by=397,363+10*math.sin(t*5)
        for k in range(5):
            player(c,100+k*85,650+20*math.sin(t*5+k),1,t,rgb(48,124,245))
        for k in range(32):
            circle(c,(k*71+t*37)%W,((k*47+t*140)%480)+210,3,rgb(255,190+(k%2)*50,72))
    circle(c,bx,by,13,rgb(255,255,255))
    for k in range(5):
        circle(c,bx+8*math.cos(k*TAU/5+t*6),by+8*math.sin(k*TAU/5+t*6),3,rgb(12,20,29))

def audio(path,seconds):
    sr=24000
    t=np.arange(int(sr*seconds),dtype=np.float64)/sr
    samples=.065*np.sin(TAU*55*t)+.035*np.sin(TAU*82.4*t)*(0.5+0.5*np.sin(TAU*1.5*t))
    for when in (0,seconds/3,2*seconds/3):
        d=t-when
        u=np.maximum(d,0)
        samples+=.20*np.sin(TAU*(75*u-10*u*u))*np.exp(-u*9)*(d>=0)
    samples*=np.minimum(1,np.maximum(0,(seconds-t)*3))
    with wave.open(str(path),"wb") as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(sr)
        out.writeframes((np.clip(samples,-.95,.95)*32767).astype("<i2").tobytes())

def render(data,out):
    theme=data.get("theme")
    if theme not in THEMES: raise ValueError("Unsupported theme")
    seconds=data.get("seconds")
    if type(seconds) is not int or seconds not in (5,10): raise ValueError("Unsupported duration")
    title=data.get("title")
    if not isinstance(title,str) or not 1<=len(title)<=64: raise ValueError("Invalid title")
    surface=skia.Surface(W,H)
    c=surface.getCanvas()
    ffmpeg=imageio_ffmpeg.get_ffmpeg_exe()
    with tempfile.TemporaryDirectory() as tmp:
        wav=Path(tmp)/"score.wav"
        audio(wav,seconds)
        args=[ffmpeg,"-hide_banner","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgba","-s",f"{W}x{H}","-r",str(FPS),"-i","pipe:0","-i",str(wav),"-c:v","libx264","-preset","ultrafast","-crf","24","-threads","2","-pix_fmt","yuv420p","-c:a","aac","-b:a","96k","-movflags","+faststart","-shortest",str(out)]
        with subprocess.Popen(args,stdin=subprocess.PIPE) as proc:
            try:
                for i in range(seconds*FPS):
                    t=i/FPS; p=t/seconds; stage=min(2,int(p*3))
                    if theme=="football": football(c,t,p,stage)
                    else: space(c,theme,t,p,stage)
                    rect(c,0,0,W,154,rgb(4,8,18,200))
                    rect(c,0,795,W,165,rgb(4,8,18,220))
                    text(c,"MALIK VIDEO ENGINE",51,19,rgb(183,198,230))
                    text(c,title,119,46,rgb(255,218,92))
                    labels=("ПОСЛЕДНИЙ ШАНС","РЕШАЮЩИЙ УДАР","ГОЛ!") if theme=="football" else ("КОСМИЧЕСКИЙ МОНСТР","ПРИБЛИЖЕНИЕ","ЗА ПРЕДЕЛОМ")
                    text(c,labels[stage],862,33)
                    rect(c,27,910,W-54,4,rgb(91,103,132))
                    rect(c,27,910,(W-54)*p,4,rgb(255,218,92))
                    frame=surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)
                    proc.stdin.write(frame.tobytes())
                proc.stdin.close()
                if proc.wait(timeout=10)!=0: raise RuntimeError("FFmpeg encoding failed")
            except BaseException:
                proc.kill()
                proc.wait()
                raise
    if not Path(out).is_file() or Path(out).stat().st_size<1000:
        raise RuntimeError("No MP4 output")

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true")
    parser.add_argument("--output")
    args=parser.parse_args()
    if args.check:
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/"smoke.mp4"
            render({"theme":"magnetar","seconds":5,"title":"МАГНЕТАР"},out)
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-v","error","-i",str(out),"-f","null","-"],check=True,timeout=20)
            print("Skia MP4 smoke PASS")
    else:
        import sys
        render(json.loads(sys.stdin.read()),Path(args.output))
