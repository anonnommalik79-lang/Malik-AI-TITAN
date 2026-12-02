"""Interpret bounded animation programs and encode verified MP4 files on CPU."""
import json
import math
import os
import random
import re
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
import numpy as np
import skia
import imageio_ffmpeg

from motion_draw import FONT, disc, ellipse, glow, line, paint, rect, rgb, ring, text
from motion_fx import EFFECTS, ton_frame
from motion_timeline import draw_in_caption, timeline_frames
from motion_shots import SHOTS

W,H=720,1280
# Free Render has 0.15 vCPU; budget the number and size of drawn frames.
DRAW_W,DRAW_H=360,640
MAX_FRAMES=360
HD_W,HD_H=1080,1920
HD_FPS=15
HD_MAX_SECONDS=6
HD_MIN_BYTES=850_000
TAU=math.tau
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
    if kind == "orbit":
        a = t * 1.3
        glow(c, x + 192 * math.cos(a), y + 73 * math.sin(a), 44, "5689C8", 165)
        disc(c, x + 192 * math.cos(a), y + 73 * math.sin(a), 23, "ADDEFF")
def football(c,t,u,seed,shot=None):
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
    progress = u if shot is None else (shot + u) / 3
    k=max(0,min(1,(progress-.3)/.5)); bx=360+235*math.sin(k*1.7);by=960-360*k-90*math.sin(math.pi*k)
    disc(c,bx,by,17-6*k,"FFFFFF");disc(c,bx,by,6-2*k,"202534")
    for j in range(9):disc(c,bx-j*5,by+j*9,3,"FFFFFF",max(0,120-j*13))
def graphic(c,t,u,seed):
    stars(c,t,seed)
    for j in range(5):
        h=80+(.5+.5*math.sin(j*2.1+t*.8))*350
        rect(c,90+j*115,900-h,75,h,"43B5E9",210)
    for j in range(4):
        ring(c,360,560,100+j*60+(t*25)%60,"7669F6",100-j*15,3)

def wave_trace(c, x, y, w, h, color, alpha, phase):
    path = skia.Path()
    for i in range(65):
        fraction = i / 64
        px = x - w / 2 + w * fraction
        py = y + h / 2 * math.sin(TAU * fraction * 2 - phase)
        if i == 0:
            path.moveTo(px, py)
        else:
            path.lineTo(px, py)
    c.drawPath(path, paint(color, alpha, 5))


def product_shot(c, t, u, shot):
    palette = [("10213F", "6DD8FF"), ("28153D", "E5ACFF"), ("152A25", "ABFFD3")]
    backdrop, accent = palette[shot]
    c.clear(rgb(backdrop))
    y = 600 + 30 * math.sin(t * 2)
    if shot == 1:
        # Macro product detail: the circular emblem and material fill the frame.
        c.save()
        c.translate(360, 590)
        c.rotate(15 * math.sin(t * .7))
        rect(c, -340, -420, 680, 840, "100B27")
        glow(c, 0, 0, 310, accent, 170)
        for radius in (190, 155, 112):
            ring(c, 0, 0, radius, accent, 210, 4)
        c.rotate(t * 28)
        for j in range(12):
            a = j * TAU / 12
            line(c, 125 * math.cos(a), 125 * math.sin(a), 175 * math.cos(a), 175 * math.sin(a), "F6EAFF", 215, 5)
        disc(c, 0, 0, 80 + 5 * math.sin(t * 2), "E3CCFF")
        c.restore()
        return
    if shot == 2:
        # Hero reveal: silhouette on a pedestal, rays and a moving spotlight.
        for j in range(7):
            x = 360 + (j - 3) * 94
            line(c, x, 155, 360, 910, accent, 85, 8)
        rect(c, 80, 890, 560, 85, "0B2820")
        ellipse(c, 360, 890, 280, 47, accent, 165)
    glow(c, W / 2, y, 330, accent, 170)
    ellipse(c, W / 2, y + 176, 158, 26, "030609", 185)
    c.save()
    c.translate(W / 2, y)
    c.rotate(-15 + 30 * u)
    for offset in range(12, 0, -1):
        rect(c, -100 + offset, -147 + offset, 200, 294, "111828")
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeLinear(
        [(-100, -148), (100, 148)], [rgb(accent), rgb(backdrop), rgb(accent)]
    ))
    c.drawRoundRect(skia.Rect.MakeXYWH(-100, -147, 200, 294), 11, 11, p)
    ellipse(c, 0, 0, 56, 56, "FFFFFF", 220, 2)
    c.restore()


def scale_around(c, zoom, x, y):
    c.translate(x, y)
    c.scale(zoom, zoom)
    c.translate(-x, -y)


def storyboard(c, scene, u, t, seed, art_only):
    c.clear(rgb(scene["background"]))
    ease = u * u * (3 - 2 * u)
    camera = scene.get("camera")
    if camera:
        zoom = 1 + (camera["zoom"] - 1) * ease
        c.translate((0.5 - camera["x"]) * W * ease * zoom, (0.5 - camera["y"]) * H * ease * zoom)
        scale_around(c, zoom, W / 2, H / 2)
    for index, obj in enumerate(scene["objects"]):
        x = (obj["x"] + (obj.get("toX", obj["x"]) - obj["x"]) * ease) * W
        y = (obj["y"] + (obj.get("toY", obj["y"]) - obj["y"]) * ease) * H
        radius = obj.get("orbit", 0) * W
        x += radius * math.sin(TAU * u)
        y += radius * (1 - math.cos(TAU * u)) * .45
        scale = 1 + (obj.get("endScale", 1) - 1) * ease
        w = obj["w"] * W * scale
        h = obj["h"] * H * scale
        col = obj["color"]
        opacity = obj.get("opacity", 1)
        alpha = int(255 * (opacity + (obj.get("endOpacity", opacity) - opacity) * ease))
        if alpha == 0:
            continue
        c.save()
        c.translate(x, y)
        c.rotate(obj.get("rotation", 0) + obj.get("spin", 0) * u)
        typ = obj["type"]
        if typ == "text" and art_only:
            c.restore()
            continue
        if typ == "circle":
            disc(c, 0, 0, w / 2, col, alpha)
        elif typ == "ellipse":
            ellipse(c, 0, 0, w / 2, h / 2, col, alpha)
        elif typ == "rect":
            rect(c, -w / 2, -h / 2, w, h, col, alpha)
        elif typ == "ring":
            ellipse(c, 0, 0, w / 2, h / 2, col, alpha, max(2, min(12, w * .035)))
        elif typ == "line":
            line(c, -w / 2, h / 2, w / 2, -h / 2, col, alpha, 5)
        elif typ == "glow":
            glow(c, 0, 0, max(1, w / 2), col, alpha)
        elif typ == "text":
            font = skia.Font(FONT, max(10, min(100, h)))
            label = obj["text"]
            measured = font.measureText(label)
            if measured > max(1, w):
                font.setSize(font.getSize() * max(1, w) / measured)
            c.drawString(label, -font.measureText(label) / 2, 0, font, paint(col, alpha))
        elif typ == "polygon":
            path = skia.Path()
            for i, (px, py) in enumerate(obj["points"]):
                (path.moveTo if i == 0 else path.lineTo)((px - .5) * w, (py - .5) * h)
            path.close()
            c.drawPath(path, paint(col, alpha))
        elif typ == "particles":
            rng = random.Random(seed * 37 + index)
            for i in range(obj.get("count", 36)):
                depth = rng.random()
                px = ((rng.random() + t * .05 * depth) % 1 - .5) * w
                py = ((rng.random() - t * .06 * depth) % 1 - .5) * h
                disc(c, px, py, 1 + 4 * depth, col, alpha * (.25 + .75 * depth))
        elif typ == "orb":
            r = max(1, w / 2)
            glow(c, 0, 0, r * 1.35, col, alpha // 3)
            p = paint(col, alpha)
            p.setShader(skia.GradientShader.MakeRadial(
                (-r * .29, -r * .34), r * 1.5, [rgb("FFFFFF"), rgb(col), rgb("07091B")], [0, .4, 1]
            ))
            c.drawCircle(0, 0, r, p)
        elif typ == "wave":
            wave_trace(c, 0, 0, w, h, col, alpha, t * 3)
        elif typ in EFFECTS:
            EFFECTS[typ](c, w, h, col, alpha, t, u, obj.get("count", 24), seed + index)
        c.restore()


def draw_scene(surface, scene, idx, t, u, art_only=False):
    c = surface.getCanvas()
    c.clear(rgb("080E1B"))
    c.save()
    c.scale(surface.width() / W, surface.height() / H)
    kind = scene["kind"]
    shot = scene.get("shot")
    if kind == "storyboard":
        c.save()
        storyboard(c, scene, u, t, idx + 11, art_only)
        c.restore()
        if not art_only and not any(obj["type"] == "text" and max(
            obj.get("opacity", 1), obj.get("endOpacity", obj.get("opacity", 1))) >= .25 for obj in scene["objects"]):
            draw_in_caption(c, scene["caption"], W, H)
    elif kind == "ton":
        ton_frame(c, shot, t, u, scene["caption"], scene.get("labels", []), art_only)
    elif shot is None:
        if kind == "football":
            football(c, t, u, idx + 11)
        elif kind == "graphic":
            graphic(c, t, u, idx + 11)
        else:
            space(c, t, u, kind, idx + 11)
        if not art_only:
            draw_in_caption(c, scene["caption"], W, H)
    else:
        if kind in SHOTS:
            SHOTS[kind](c, t, u, shot)
        elif kind == "ad":
            product_shot(c, t, u, shot)
        else:
            c.save()
            scale_around(c, 1 + .12 * shot + .05 * u, W / 2, 580)
            space(c, t, u, kind, 11)
            c.restore()
        if not art_only:
            draw_in_caption(c, scene["caption"], W, H)
    c.restore()


def frame(surface, scene, idx, t, u, art_only=False):
    draw_scene(surface, scene, idx, t, u, art_only=art_only)
    return rgba(surface)


def rgba(surface):
    return surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)


def audio(path, seconds, style, cuts):
    rate = 24000
    # Synthesize bounded one-second blocks using absolute timestamps so the
    # waveform and fades are unchanged without full-duration NumPy arrays.
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        for offset in range(0, int(rate * seconds), rate):
            t = np.arange(offset, min(offset + rate, int(rate * seconds))) / rate
            fade = np.clip(np.minimum(t / .2, (seconds - t) / .35), 0, 1)
            roots = {"ambient": 55, "pulse": 65.41, "bright": 130.81, "cinematic": 55}
            root = roots.get(style, 0)
            pcm = np.zeros_like(t)
            if root:
                pcm = .09 * np.sin(TAU * root * t) + .035 * np.sin(TAU * root * 1.5 * t)
                beat = t % (.75 if style == "ambient" else .5)
                pcm += .11 * np.exp(-beat * 18) * np.sin(TAU * (54 * beat + 4 * np.sqrt(beat)))
                for cut in cuts:
                    hit = np.maximum(t - cut, 0)
                    pcm += .08 * (t >= cut) * np.exp(-hit * 6) * np.sin(TAU * root * 3 * hit)
            if style == "cinematic":
                notes = [110, 130.81, 146.83, 164.81, 146.83, 130.81]
                for idx, (start, stop) in enumerate(zip([0, *cuts], [*cuts, seconds])):
                    phase = np.clip((t - start) / (stop - start), 0, 1)
                    envelope = np.sin(np.pi * phase) ** 2
                    pcm += .055 * envelope * np.sin(TAU * notes[idx % len(notes)] * t)
                    pcm += .025 * envelope * np.sin(TAU * notes[idx % len(notes)] * 1.5 * t)
            wav.writeframesraw((pcm * fade * 32767).astype("<i2").tobytes())


def event(stage, **fields):
    print(json.dumps({"stage": stage, **fields}), flush=True)


def inspect_frames(surface, scenes, times, preview):
    event("executing")
    previous_art = []
    assessed_duration = 0.0
    moving_duration = 0.0
    still_shots = []
    for idx, scene in enumerate(scenes):
        start, stop = times[idx:idx + 2]
        try:
            samples = [frame(surface, scene, idx, start + (stop - start) * u, u, art_only=True)[::4, ::4, :3].copy()
                       for u in (.2, .5, .8)]
        except (ValueError, KeyError, TypeError, RuntimeError) as error:
            raise ValueError(f"MOTION_SCENE: shot {idx + 1}: {error}") from error
        meaningful = any(np.any(sample.std(axis=(0, 1)) > 2.5) for sample in samples)
        if not meaningful:
            raise ValueError(f"MOTION_SCENE: shot {idx + 1} is visually blank")
        if scene["kind"] == "storyboard" or scene.get("shot") is not None:
            # Sample real artwork with titles removed. Compare every prior shot,
            # including non-adjacent repeats; never accept a text-only change.
            art = np.stack(samples).astype(np.int16)
            if any(np.mean(np.abs(earlier - art)) < 3 for earlier in previous_art):
                raise ValueError(f"MOTION_SCENE: shot {idx + 1} repeats the previous composition. Change the subject framing or action, not just the caption")
            previous_art.append(art)
            motion = max(np.mean(np.abs(art[1] - art[0])),
                         np.mean(np.abs(art[2] - art[1])))
            seconds = stop - start
            assessed_duration += seconds
            if motion >= .35:
                moving_duration += seconds
            else:
                still_shots.append((seconds, idx + 1))
        if idx == 0:
            frame(surface, scene, idx, (start + stop) / 2, .5)
            surface.makeImageSnapshot().save(str(preview), skia.kPNG)
    # Allow establishing stills, but require motion in at least half of
    # the assessed timeline, weighted by playback time rather than shot count.
    if moving_duration + 1e-8 < assessed_duration * .5:
        _, longest_still = max(still_shots, key=lambda shot: shot[0])
        raise ValueError(f"MOTION_SCENE: shot {longest_still}: no visible artwork motion across enough of the timeline. Animate subjects, camera or effects, not just text")
    event("preview")


def verify_mp4(ffmpeg, path, expected_frames, width, height, fps, times):
    # Decode every frame at a reduced inspection size, not just sampled
    # previews or the MP4 stream header. Audio must decode too.
    sample_width, sample_height = 48, 80
    # Keep the decoder's diagnostics off the pipe to avoid a stdout/stderr
    # deadlock. Inspect bounded blocks instead of capturing all frames in RAM.
    frame_bytes = sample_width * sample_height
    first_blank = None
    count = 0
    with tempfile.TemporaryFile() as diagnostics:
        with subprocess.Popen(
            [ffmpeg, "-v", "info", "-nostats", "-xerror", "-threads", "1", "-i", str(path),
             "-map", "0:v:0", "-filter_threads", "1", "-vf", f"scale={sample_width}:{sample_height}:flags=area,format=gray",
             "-fps_mode", "passthrough", "-threads:v", "1", "-f", "rawvideo", "pipe:1",
             "-map", "0:a:0", "-vn", "-f", "null", os.devnull],
            stdout=subprocess.PIPE, stderr=diagnostics,
        ) as decoder:
            try:
                while True:
                    block = decoder.stdout.read(frame_bytes * 16)
                    if not block:
                        break
                    if len(block) % frame_bytes:
                        raise RuntimeError("MP4 decoded a partial frame")
                    pixels = np.frombuffer(block, dtype=np.uint8).reshape(-1, frame_bytes)
                    level = pixels.mean(axis=1)
                    blank = np.flatnonzero((pixels.std(axis=1) < 1.25) & ((level < 9) | (level > 246)))
                    if blank.size and first_blank is None:
                        first_blank = count + int(blank[0])
                    count += len(pixels)
                    if count > expected_frames:
                        raise RuntimeError("MP4 decoded too many frames")
                if decoder.wait() != 0:
                    raise RuntimeError("MP4 decode failed")
            except BaseException:
                if decoder.poll() is None:
                    decoder.kill()
                raise
        diagnostics.seek(0)
        source = diagnostics.read(65536).decode(errors="replace").split("Stream mapping:", 1)[0]
    if count != expected_frames:
        raise RuntimeError("MP4 did not decode the expected number of frames")
    if not re.search(rf"Stream #0:\d+[^\n]*Video:[^\n]*\b{width}x{height}\b", source):
        raise RuntimeError("MP4 did not decode at the expected size")
    if first_blank is not None:
        shot = min(len(times) - 1, int(np.searchsorted(times, first_blank / fps, side="right")))
        raise ValueError(f"MOTION_SCENE: shot {shot}: encoded frame {first_blank + 1} at {first_blank / fps:.2f}s is blank")


def main():
    spec = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    scenes = spec["scenes"]
    duration = int(spec["duration"])
    if not 1 <= len(scenes) <= 8 or not 4 <= duration <= 30:
        raise ValueError("Invalid duration/scenes")
    for scene in scenes:
        if scene["kind"] not in {"blackhole", "magnetar", "orbit", "football", "graphic", "storyboard", "wave", "ad", "ton"}:
            raise ValueError("Invalid scene")
        if not 1 <= len(scene["caption"]) <= 100:
            raise ValueError("Invalid caption")

    if hasattr(os, "nice"):
        os.nice(8)
    max_bytes = int(spec.get("maxBytes", 900000))
    quality = spec.get("quality", "standard")
    if quality not in ("standard", "1080p"):
        raise ValueError("Invalid Motion quality")
    hd = quality == "1080p"
    if hd and (duration > HD_MAX_SECONDS or max_bytes < HD_MIN_BYTES):
        raise ValueError("1080p exceeds the available duration or delivery budget")
    fps = HD_FPS if hd else min(18, max(10, MAX_FRAMES // duration))
    frame_count = duration * fps
    bitrate = int(max_bytes * 8 * .82 / duration)
    audio_rate = max(14000, min(48000, bitrate // 5))
    video_rate = bitrate - audio_rate
    width, height = (HD_W, HD_H) if hd else ((432, 768) if video_rate < 350000 else (540, 960))
    draw_w, draw_h = (HD_W, HD_H) if hd else (DRAW_W, DRAW_H)
    # Draw every HD frame at its final resolution. The preview and storyboard
    # gate retain the small canvas; HD uses the heavier one only for encoding.
    filters = "format=yuv420p" if hd else f"scale={width}:{height}:flags=bilinear,format=yuv420p"
    weights = [scene.get("weight", 1) for scene in scenes]
    times = np.concatenate(([0], np.cumsum(weights) * duration / sum(weights)))
    inspect_frames(skia.Surface(DRAW_W, DRAW_H), scenes, times, out.with_suffix(".png"))
    surface = skia.Surface(draw_w, draw_h)
    wav = out.with_suffix(".wav")
    audio(wav, duration, spec.get("audio", "ambient"), times[1:-1])
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
           "-pixel_format", "rgba", "-video_size", f"{draw_w}x{draw_h}", "-framerate", str(fps),
           "-i", "pipe:0", "-i", str(wav), "-vf", filters,
           "-filter_threads", "1", "-c:v", "libx264", "-threads", "1", "-preset", "veryfast",
           "-crf", "24", "-maxrate", str(video_rate), "-bufsize", str(max(10000, video_rate // 2)),
           "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", str(audio_rate),
           "-movflags", "+faststart", "-shortest", str(out)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    event("rendering")
    try:
        for rendered in timeline_frames(surface, scenes, times, fps, frame_count, draw_scene, rgba):
            proc.stdin.write(memoryview(np.ascontiguousarray(rendered)).cast("B"))
        proc.stdin.close()
        event("encoding")
        if proc.wait() != 0:
            raise RuntimeError("FFmpeg failed")
    except BaseException:
        proc.kill()
        proc.wait()
        raise
    finally:
        wav.unlink(missing_ok=True)
    if not out.exists() or not 1024 <= out.stat().st_size <= max_bytes:
        raise RuntimeError("Invalid MP4 size")
    event("verifying")
    verify_mp4(ffmpeg, out, frame_count, width, height, fps, times)
    event("verified", quality=quality, width=width, height=height, fps=fps)


if __name__ == "__main__":
    main()
