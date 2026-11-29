"""CPU-only bounded animation renderer. No generated code execution or external media."""
import json, math, os, random, subprocess, sys, wave
from pathlib import Path
import numpy as np
import skia
import imageio_ffmpeg

W,H=720,1280
# Free Render has 0.15 vCPU; budget the number and size of drawn frames.
DRAW_W,DRAW_H=360,640
MAX_FRAMES=180
TAU=math.tau
FONT=skia.Typeface.MakeFromName("DejaVu Sans",skia.FontStyle.Bold()) or skia.Typeface.MakeDefault()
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
def glow(c,x,y,r,col):
    p=skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeRadial((x,y),r,[rgb(col),skia.ColorTRANSPARENT]))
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
def planet(c,x,y,r,t):
    glow(c,x,y,r*1.35,"136BA9")
    disc(c,x,y,r,"215DAD")
    c.save();path=skia.Path();path.addCircle(x,y,r);c.clipPath(path,doAntiAlias=True)
    for i in range(8):
        a=i*2.4+t*.12
        ellipse(c,x+r*.85*math.cos(a),y+r*.6*math.sin(a*1.3),r*.42,r*.23,"3FAD8A",230)
    p=skia.Paint(AntiAlias=True);p.setShader(skia.GradientShader.MakeLinear([(x-r,y-r),(x+r,y+r)],[skia.ColorTRANSPARENT,skia.ColorSetARGB(200,0,5,24)]))
    c.drawCircle(x,y,r,p);c.restore()
    for dx in (-.34,.34):
        disc(c,x+dx*r,y-r*.08,r*.20,"FFFFFF")
        disc(c,x+dx*r+r*.055,y-r*.08,r*.09,"111827")
    ellipse(c,x,y+r*.30,r*.16,r*.10,"091426")
def stars(c,t,seed):
    q=random.Random(seed)
    for i in range(150):
        x=(q.random()*W+t*(i%3+1)*6)%W;y=q.random()*H
        disc(c,x,y,1+i%3*.65,"BFDFFF",80+int(110*(.5+.5*math.sin(t*2+i))))
def space(c,t,u,kind,seed):
    stars(c,t,seed);x=360+math.sin(t*.6)*22;y=565+math.cos(t*.7)*25
    if kind=="blackhole":
        glow(c,x,y,300,"A33C13")
        c.save();c.translate(x,y);c.rotate(-17+4*math.sin(t*.7))
        for j in range(25):
            r=105+j*5
            ellipse(c,0,0,r,r*.34,"FFB65D" if j%4 else "FF622D",150-j*3,3)
        q=random.Random(seed)
        for j in range(180):
            a=q.random()*TAU+t*(1.1+j%3*.2);r=118+q.random()*145
            disc(c,math.cos(a)*r,math.sin(a)*r*.34,1+j%3,"FFE1A8",190)
        c.restore();disc(c,x,y,100,"020208");ring(c,x,y,103,"FFC675",245,5)
    elif kind=="magnetar":
        glow(c,x,y,250,"794DFF")
        c.save();c.translate(x,y);c.rotate(22*math.sin(t*.9))
        for j in range(7):
            r=112+j*22+10*math.sin(t*3+j)
            ellipse(c,0,0,r*.58,r,"7E9AFF",200-j*13,3)
        c.restore();disc(c,x,y,92,"6455E8")
        glow(c,x-25,y-25,90,"C9D9FF");ring(c,x,y,94,"C8B5FF",240,4)
    else:
        glow(c,x,y,225,"EE7832");disc(c,x,y,104,"F9AC4B")
        glow(c,x-25,y-35,90,"FFF2BD")
        for j in range(3):ellipse(c,x,y,155+j*38,55+j*15,"456899",110,2)
    planet(c,95+u*100,920-u*180,48,t)
def football(c,t,u,seed):
    rect(c,0,380,W,650,"123E35")
    for i in range(8):
        rect(c,0,380+i*90,W,90,"1B5440" if i%2 else "184937")
    line(c,0,1010,W,1010,"E5FFF2",220,4)
    line(c,105,500,615,500,"F1F6FF",255,7);line(c,105,500,105,760,"F1F6FF",255,7);line(c,615,500,615,760,"F1F6FF",255,7)
    for x in range(110,616,28):line(c,x,500,x,760,"C1E8E0",85,1)
    for y in range(520,760,25):line(c,105,y,615,y,"C1E8E0",85,1)
    q=random.Random(seed)
    for j in range(260):disc(c,q.random()*W,210+q.random()*160,2+q.random()*3,["BBD7FF","FFD381","8896AB"][j%3],170)
    x=360+math.sin(t*3)*45;y=830
    disc(c,x,y-105,25,"E4B28A")
    rect(c,x-27,y-77,54,69,"5DA7FF")
    line(c,x-10,y-9,x-35+28*math.sin(t*6),y+75,"D8E9F7",255,14)
    line(c,x+10,y-9,x+35-28*math.sin(t*6),y+75,"D8E9F7",255,14)
    k=max(0,min(1,(u-.3)/.5)); bx=360+235*math.sin(k*1.7);by=960-360*k-90*math.sin(math.pi*k)
    disc(c,bx,by,17-6*k,"FFFFFF");disc(c,bx,by,6-2*k,"202534")
    for j in range(9):disc(c,bx-j*5,by+j*9,3,"FFFFFF",max(0,120-j*13))
def graphic(c,t,u,seed):
    stars(c,t,seed)
    for j in range(5):
        h=80+(.5+.5*math.sin(j*2.1+t*.8))*350
        rect(c,90+j*115,900-h,75,h,"43B5E9",210)
    for j in range(4):
        ring(c,360,560,100+j*60+(t*25)%60,"7669F6",100-j*15,3)

def storyboard(c,scene,u):
    # A bounded declarative scene program: no eval, imports, files or network.
    c.clear(rgb(scene["background"]))
    ease=u*u*(3-2*u)
    for o in scene["objects"]:
        x=(o["x"]+(o.get("toX",o["x"])-o["x"])*ease)*W
        y=(o["y"]+(o.get("toY",o["y"])-o["y"])*ease)*H
        k=1+(o.get("endScale",1)-1)*ease
        w=o["w"]*W*k; h=o["h"]*H*k; col=o["color"]
        a=int(255*(o.get("opacity",1)+(o.get("endOpacity",o.get("opacity",1))-o.get("opacity",1))*ease))
        typ=o["type"]
        if typ=="circle":disc(c,x,y,w/2,col,a)
        elif typ=="ellipse":ellipse(c,x,y,w/2,h/2,col,a)
        elif typ=="rect":rect(c,x-w/2,y-h/2,w,h,col,a)
        elif typ=="ring":ellipse(c,x,y,w/2,h/2,col,a,max(2,min(12,w*.035)))
        elif typ=="line":line(c,x-w/2,y-h/2,x+w/2,y+h/2,col,a,5)
        elif typ=="glow":
            c.saveLayerAlpha(None,a)
            glow(c,x,y,max(1,w/2),col)
            c.restore()
        elif typ=="text":
            font=skia.Font(FONT,max(10,min(100,h)))
            label=o.get("text","")
            measured=font.measureText(label)
            if measured>max(1,w):font.setSize(font.getSize()*max(1,w)/measured)
            c.drawString(label,x-font.measureText(label)/2,y,font,paint(col,a))

def frame(surface,scene,idx,t,u,total):
    c=surface.getCanvas();c.clear(rgb("080E1B"));c.save();c.scale(DRAW_W/W,DRAW_H/H)
    if scene["kind"]=="storyboard":
        storyboard(c,scene,u)
        c.restore()
        return surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType).tobytes()
    if scene["kind"]=="football":football(c,t,u,idx+11)
    elif scene["kind"]=="graphic":graphic(c,t,u,idx+11)
    else:space(c,t,u,scene["kind"],idx+11)
    rect(c,0,0,W,190,"080E1B",205)
    text(c,"MALIK MOTION",W/2,65,27,"8EA8CF")
    text(c,str(idx+1).zfill(2)+" / "+str(total).zfill(2),W/2,113,23,"FFD23F")
    rect(c,40,145,640,5,"25354A");rect(c,40,145,640*(idx+u)/total,5,"FFD23F")
    rect(c,24,1010,W-48,212,"071020",225)
    rows=wrap(scene["caption"],24)
    for j,s in enumerate(rows):text(c,s,W/2,1057+j*48,44,"FFFFFF" if j else "FFD23F",640)
    c.restore()
    return surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType).tobytes()
def audio(path,seconds):
    rate=24000;n=int(rate*seconds);t=np.arange(n)/rate
    fade=np.minimum(1,np.minimum(t/.2,(seconds-t)/.35))
    beat=np.exp(-((t%0.5)*12))*np.sin(2*np.pi*(54*t+2*np.sin(t*3)))
    a=(.12*np.sin(TAU*55*t)+.05*np.sin(TAU*82.5*t)+.08*beat)*fade
    with wave.open(str(path),"wb") as w:w.setnchannels(1);w.setsampwidth(2);w.setframerate(rate);w.writeframes((a*32767).astype("<i2").tobytes())
def main():
    spec=json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"));out=Path(sys.argv[2])
    scenes=spec["scenes"];duration=int(spec["duration"])
    if not 1<=len(scenes)<=8 or not 4<=duration<=30:raise ValueError("Invalid duration/scenes")
    for s in scenes:
        if s["kind"] not in {"blackhole","magnetar","orbit","football","graphic","storyboard"} or not 1<=len(s["caption"])<=100:raise ValueError("Invalid scene")
    fps=min(12,max(6,MAX_FRAMES//duration))
    wav=out.with_suffix(".wav");audio(wav,duration)
    ff=imageio_ffmpeg.get_ffmpeg_exe()
    cmd=[ff,"-hide_banner","-loglevel","error","-y","-f","rawvideo","-pixel_format","rgba","-video_size",f"{DRAW_W}x{DRAW_H}","-framerate",str(fps),"-i","pipe:0","-i",str(wav),"-vf",f"scale={W}:{H}:flags=fast_bilinear,format=yuv420p","-filter_threads","1","-c:v","libx264","-threads","1","-preset","ultrafast","-crf","24","-pix_fmt","yuv420p","-c:a","aac","-b:a","96k","-movflags","+faststart","-shortest",str(out)]
    surface=skia.Surface(DRAW_W,DRAW_H);proc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    try:
        for i in range(duration*fps):
            q=i/(duration*fps)*len(scenes);idx=min(len(scenes)-1,int(q))
            proc.stdin.write(frame(surface,scenes[idx],idx,i/fps,q-idx,len(scenes)))
        proc.stdin.close()
        if proc.wait()!=0:raise RuntimeError("FFmpeg failed")
    except BaseException:
        proc.kill();proc.wait();raise
    finally:
        wav.unlink(missing_ok=True)
    if not out.exists() or out.stat().st_size<1024:raise RuntimeError("Empty output")
if __name__=="__main__":main()
