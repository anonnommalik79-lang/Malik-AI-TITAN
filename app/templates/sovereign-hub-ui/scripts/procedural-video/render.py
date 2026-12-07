"""Interpret bounded animation programs and encode verified MP4 files on CPU."""
import json
import math
import os
import random
import re
import subprocess
import sys
from pathlib import Path
import numpy as np
import skia
import imageio_ffmpeg

from motion_draw import FONT, disc, ellipse, glow, line, paint, rect, rgb, ring, text
from motion_fx import EFFECTS, ton_frame
from motion_timeline import draw_in_caption, draw_short_headline, motion_path, timeline_frames
from motion_shots import SHOTS
from motion_lunar_subjects import lunar_astronaut, lunar_lander
from motion_audio import CUT_SOUNDS, STYLES, mix_track, verify_narration, write_captions
from motion_world import FRAMINGS, LIGHTS, MATERIALS, WORLDS, dial, draw_world, material_paint

W,H=720,1280
# Free Render has 0.15 vCPU; budget the number and size of drawn frames.
DRAW_W,DRAW_H=360,640
MAX_FRAMES=360
HD_W,HD_H=1080,1920
HD_FPS=15
HD_MAX_SECONDS=6
HD_MIN_BYTES=850_000
STUDIO_MIN_BYTES=6_000_000
ASPECTS = {"9:16": (9, 16), "16:9": (16, 9), "1:1": (1, 1), "4:3": (4, 3), "21:9": (21, 9)}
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


def storyboard(c, scene, u, t, seed, art_only, W, H, pixels):
    if scene.get("world"):
        draw_world(c, scene["world"], W, H, pixels, u, seed)
    else:
        c.clear(rgb(scene["background"]))
    ease = u * u * (3 - 2 * u)
    camera = scene.get("camera")
    if camera:
        zoom = 1 + (camera["zoom"] - 1) * ease
        if camera.get("keyframes"):
            camera_x, camera_y = motion_path(camera["keyframes"], u, camera.get("interpolation", "smooth"))
        else:
            camera_x = .5 + (camera["x"] - .5) * ease
            camera_y = .5 + (camera["y"] - .5) * ease
        c.translate((0.5 - camera_x) * W * zoom, (0.5 - camera_y) * H * zoom)
        scale_around(c, zoom, W / 2, H / 2)
    for index, obj in enumerate(scene["objects"]):
        if obj.get("keyframes"):
            x, y = motion_path(obj["keyframes"], u, obj.get("interpolation", "smooth"))
        else:
            x = obj["x"] + (obj.get("toX", obj["x"]) - obj["x"]) * ease
            y = obj["y"] + (obj.get("toY", obj["y"]) - obj["y"]) * ease
        x, y = x * W, y * H
        radius = obj.get("orbit", 0) * min(W, H)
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
        material = obj.get("material")
        shaded = material_paint(material, col, alpha, w, h) if material and typ in ("circle", "ellipse", "rect", "polygon") else None
        if typ == "text" and art_only:
            c.restore()
            continue
        if typ == "circle":
            if shaded:
                c.drawCircle(0, 0, w / 2, shaded)
            else:
                disc(c, 0, 0, w / 2, col, alpha)
        elif typ == "ellipse":
            if shaded:
                c.drawOval(skia.Rect.MakeLTRB(-w / 2, -h / 2, w / 2, h / 2), shaded)
            else:
                ellipse(c, 0, 0, w / 2, h / 2, col, alpha)
        elif typ == "rect":
            if shaded:
                radius = min(w, h) * .12
                c.drawRoundRect(skia.Rect.MakeXYWH(-w / 2, -h / 2, w, h), radius, radius, shaded)
            else:
                rect(c, -w / 2, -h / 2, w, h, col, alpha)
        elif typ == "dial":
            dial(c, w, h, col, alpha, u)
        elif typ == "lunar_lander":
            lunar_lander(c, w, h, col, alpha, u)
        elif typ == "lunar_astronaut":
            lunar_astronaut(c, w, h, col, alpha, u)
        elif typ == "shadow":
            shade = paint(col, alpha)
            shade.setMaskFilter(skia.MaskFilter.MakeBlur(skia.BlurStyle.kNormal_BlurStyle, max(1, min(w, h) * .18)))
            c.drawOval(skia.Rect.MakeLTRB(-w / 2, -h / 2, w / 2, h / 2), shade)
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
        elif typ == "arrow":
            tail, tip = -w * .5, w * .5
            head = max(7, min(w * .26, h * .6))
            stroke = max(3, min(8, h * .14))
            line(c, tail, 0, tip, 0, col, alpha, stroke)
            line(c, tip, 0, tip - head, -.55 * head, col, alpha, stroke)
            line(c, tip, 0, tip - head, .55 * head, col, alpha, stroke)
        elif typ in ("polygon", "path"):
            path = skia.Path()
            for i, (px, py) in enumerate(obj["points"]):
                (path.moveTo if i == 0 else path.lineTo)((px - .5) * w, (py - .5) * h)
            if typ == "polygon":
                path.close()
                c.drawPath(path, shaded or paint(col, alpha))
            else:
                p = paint(col, alpha, max(2, min(8, h * .06)))
                p.setStrokeJoin(skia.Paint.kRound_Join)
                p.setStrokeCap(skia.Paint.kRound_Cap)
                c.drawPath(path, p)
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
    kind = scene["kind"]
    shot = scene.get("shot")
    art_only = art_only or scene.get("_hideTitles", False)
    caption = not art_only and not scene.get("_speechCaptions", False)
    if kind == "storyboard":
        scale = max(surface.width(), surface.height()) / H
        width, height = surface.width() / scale, surface.height() / scale
        c.scale(scale, scale)
        c.save()
        storyboard(c, scene, u, t, idx + 11, art_only, width, height, max(surface.width(), surface.height()))
        c.restore()
        if not art_only and scene.get("headline"):
            draw_short_headline(c, scene["headline"], width, height)
        if caption and (scene.get("headline") or not any(obj["type"] == "text" and max(
            obj.get("opacity", 1), obj.get("endOpacity", obj.get("opacity", 1))) >= .25 for obj in scene["objects"])):
            draw_in_caption(c, scene["caption"], width, height)
    else:
        scale = min(surface.width() / W, surface.height() / H)
        c.translate((surface.width() - W * scale) / 2, (surface.height() - H * scale) / 2)
        c.scale(scale, scale)
        if kind == "ton":
            ton_frame(c, shot, t, u, scene["caption"], scene.get("labels", []), not caption)
        elif shot is None:
            if kind == "football":
                football(c, t, u, idx + 11)
            elif kind == "graphic":
                graphic(c, t, u, idx + 11)
            else:
                space(c, t, u, kind, idx + 11)
            if caption:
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
            if caption:
                draw_in_caption(c, scene["caption"], W, H)
    c.restore()


def frame(surface, scene, idx, t, u, art_only=False):
    draw_scene(surface, scene, idx, t, u, art_only=art_only)
    return rgba(surface)


def rgba(surface):
    return surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)


def event(stage, **fields):
    print(json.dumps({"stage": stage, **fields}), flush=True)


def inspect_frames(surface, scenes, times, preview, realism=False, inspection_dir=None):
    event("executing")
    previous_art = []
    assessed_duration = 0.0
    moving_duration = 0.0
    still_shots = []
    for idx, scene in enumerate(scenes):
        start, stop = times[idx:idx + 2]
        try:
            samples = []
            positions = (.12, .50, .88) if realism or inspection_dir is not None else (.20, .50, .80)
            for n, u in enumerate(positions, 1):
                samples.append(frame(surface, scene, idx, start + (stop - start) * u, u, art_only=True)[::4, ::4, :3].copy())
                if inspection_dir is not None:
                    surface.makeImageSnapshot().save(str(inspection_dir / f"shot-{idx + 1:02d}-{n}.png"), skia.kPNG)
        except (ValueError, KeyError, TypeError, RuntimeError) as error:
            raise ValueError(f"MOTION_SCENE: shot {idx + 1}: {error}") from error
        meaningful = any(np.any(sample.std(axis=(0, 1)) > 2.5) for sample in samples)
        if not meaningful:
            raise ValueError(f"MOTION_SCENE: shot {idx + 1} is visually blank")
        if realism:
            midpoint = samples[1].astype(np.float32).mean(axis=2)
            contrast = np.percentile(midpoint, 92) - np.percentile(midpoint, 12)
            gradients = np.abs(np.diff(midpoint, axis=0))
            texture = np.count_nonzero(gradients > 3.0) / gradients.size
            if contrast < 13 or texture < .030:
                raise ValueError(f"MOTION_SCENE: shot {idx + 1}: insufficient textured detail or lighting contrast; reframe and light the scene")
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


def verify_mp4(ffmpeg, path, expected_frames, width, height, fps, times, expect_audio=True, realism=False):
    # Decode every frame at a reduced inspection size, not just sampled
    # previews or the MP4 stream header. Audio must decode too.
    sample_width, sample_height = 48, 80
    result = subprocess.run(
        [ffmpeg, "-v", "info", "-nostats", "-xerror", "-threads", "1", "-i", str(path),
         "-map", "0:v:0", "-filter_threads", "1", "-vf", f"scale={sample_width}:{sample_height}:flags=area,format=gray",
         "-fps_mode", "passthrough", "-threads:v", "1", "-f", "rawvideo", "pipe:1",
         *(["-map", "0:a:0", "-vn", "-f", "null", os.devnull] if expect_audio else [])],
        capture_output=True, check=True,
    )
    if len(result.stdout) != expected_frames * sample_width * sample_height:
        raise RuntimeError("MP4 did not decode the expected number of frames")
    source = result.stderr.decode(errors="replace").split("Stream mapping:", 1)[0]
    video = re.search(r"Stream #0:\d+[^\n]*Video:[^\n]+", source)
    if not video or not re.search(rf"\b{width}x{height}\b.*(?<!\d){fps}(?:\.0+)? fps\b", video[0]):
        raise RuntimeError("MP4 did not decode at the expected size and frame rate")
    audio = re.search(r"Audio: ([a-z0-9_]+)", source)
    if "h264" not in video[0] or "yuv420p" not in video[0] or bool(audio) != expect_audio or (audio and audio[1] != "aac"):
        raise RuntimeError("MP4 does not match its mobile playback or audio contract")
    pixels = np.frombuffer(result.stdout, dtype=np.uint8).reshape(expected_frames, -1)
    level = pixels.mean(axis=1)
    blank = np.flatnonzero((pixels.std(axis=1) < 1.25) & ((level < 9) | (level > 246)))
    if blank.size:
        bad = int(blank[0])
        shot = min(len(times) - 1, int(np.searchsorted(times, bad / fps, side="right")))
        raise ValueError(f"MOTION_SCENE: shot {shot}: encoded frame {bad + 1} at {bad / fps:.2f}s is blank")
    changed = np.count_nonzero(np.any(pixels[1:] != pixels[:-1], axis=1))
    if changed < max(3, expected_frames * .10):
        raise ValueError("MOTION_SCENE: shot 1: encoded artwork is effectively frozen")
    if realism:
        jumps = np.diff(level)
        spikes = np.flatnonzero((jumps[:-1] * jumps[1:] < 0) & (np.minimum(np.abs(jumps[:-1]), np.abs(jumps[1:])) > 22))
        if spikes.size:
            shot = min(len(times) - 1, int(np.searchsorted(times, (int(spikes[0]) + 1) / fps, side="right")))
            raise ValueError(f"MOTION_SCENE: shot {shot}: isolated encoded brightness spike")


def aspect_size(aspect, long_edge):
    horizontal, vertical = ASPECTS[aspect]
    scale = long_edge / max(horizontal, vertical)
    return round(horizontal * scale / 2) * 2, round(vertical * scale / 2) * 2


def main():
    spec = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2]).resolve()
    scenes = spec["scenes"]
    duration = int(spec["duration"])
    max_bytes = int(spec.get("maxBytes", 900000))
    quality = spec.get("quality", "standard")
    studio = quality == "studio"
    aspect = spec.get("aspect", "16:9" if studio else "9:16")
    if aspect not in ASPECTS or quality not in ("standard", "1080p", "studio"):
        raise ValueError("Invalid Motion export format")
    if not 1 <= len(scenes) <= 8 or not 4 <= duration <= (60 if studio else 30):
        raise ValueError("Invalid duration/scenes")
    if not 100_000 <= max_bytes <= 64_000_000 or studio and max_bytes < STUDIO_MIN_BYTES:
        raise ValueError("Export exceeds the delivery budget")
    narration = spec.get("narration")
    realism = spec.get("realism") is True
    captions = (narration or {}).get("captions", "none")
    has_captions = captions != "none" and spec.get("titles", True)
    for index, scene in enumerate(scenes, 1):
        if scene["kind"] not in {"blackhole", "magnetar", "orbit", "football", "graphic", "storyboard", "wave", "ad", "ton"}:
            raise ValueError("Invalid scene")
        if not 1 <= len(scene["caption"]) <= 100:
            raise ValueError("Invalid caption")
        if scene.get("cutSound") is not None and scene["cutSound"] not in CUT_SOUNDS:
            raise ValueError(f"MOTION_SCENE: shot {index}: invalid cut accent")
        world = scene.get("world")
        if realism and (not world or scene["kind"] != "storyboard" or scene.get("transition") == "flash"):
            raise ValueError(f"MOTION_SCENE: shot {index}: realistic shots require a detailed world and a neutral transition")
        if world and (world.get("environment") not in WORLDS or world.get("light") not in LIGHTS
                or world.get("framing") not in FRAMINGS or type(world.get("seed")) is not int or not 0 <= world["seed"] <= 100000):
            raise ValueError(f"MOTION_SCENE: shot {index}: invalid world settings")
        if any(obj.get("material") is not None and obj["material"] not in MATERIALS for obj in scene.get("objects", [])):
            raise ValueError(f"MOTION_SCENE: shot {index}: unsupported material")
        scene["_hideTitles"] = spec.get("titles") is False
        scene["_speechCaptions"] = has_captions

    if hasattr(os, "nice"):
        os.nice(8)
    hd = quality == "1080p"
    if hd and (duration > HD_MAX_SECONDS or max_bytes < HD_MIN_BYTES):
        raise ValueError("1080p exceeds the available duration or delivery budget")
    fps = spec.get("fps", 30) if studio else HD_FPS if hd else min(18, max(10, MAX_FRAMES // duration))
    if fps not in (10, 11, 12, 13, 14, 15, 16, 17, 18, 24, 30, 60) or studio and fps not in (24, 30, 60):
        raise ValueError("Invalid frame rate")
    frame_count = duration * fps
    bitrate = int(max_bytes * 8 * .82 / duration)
    score = spec.get("audio", "ambient")
    has_audio = bool(narration) or score in STYLES
    audio_rate = (64000 if studio else 48000 if narration else max(14000, min(48000, bitrate // 5))) if has_audio else 0
    video_rate = bitrate - audio_rate
    native = hd or studio
    width, height = aspect_size(aspect, HD_H if native else 768 if video_rate < 350000 else 960)
    preview_size = aspect_size(aspect, DRAW_H)
    draw_w, draw_h = (width, height) if native else preview_size
    # Draw every HD frame at its final resolution. The preview and storyboard
    # gate retain the small canvas; HD uses the heavier one only for encoding.
    filters = "format=yuv420p" if native else f"scale={width}:{height}:flags=bilinear,format=yuv420p"
    weights = [scene.get("weight", 1) for scene in scenes]
    times = np.concatenate(([0], np.cumsum(weights) * duration / sum(weights)))
    inspection_dir = out.parent / "contact-frames" if "--preview-only" in sys.argv[3:] else None
    if inspection_dir is not None:
        inspection_dir.mkdir(exist_ok=True)
    inspect_size = aspect_size(aspect, 960) if inspection_dir is not None else preview_size
    inspect_frames(skia.Surface(*inspect_size), scenes, times, out.with_suffix(".png"), realism, inspection_dir)
    if inspection_dir is not None:
        return
    surface = skia.Surface(draw_w, draw_h)
    wav = out.with_suffix(".wav")
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    speech = []
    if has_audio:
        event("composing")
        cues, speech = mix_track(ffmpeg, wav, duration, times, score, narration,
                                  cut_sounds=[scene.get("cutSound") for scene in scenes[:-1]], fps=fps)
        if narration and not cues:
            raise RuntimeError("Requested speech did not produce any audible segments")
        if has_captions:
            write_captions(out.parent, cues, width, height, captions, "Arial" if os.name == "nt" else "DejaVu Sans")
            filters += ",subtitles=motion.ass"
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
           "-pixel_format", "rgba", "-video_size", f"{draw_w}x{draw_h}", "-framerate", str(fps),
           "-i", "pipe:0", *(["-i", str(wav)] if has_audio else []), "-vf", filters,
           "-filter_threads", "1", "-c:v", "libx264", "-threads", "1", "-preset", "veryfast",
           "-crf", "21" if studio and realism else "24", "-maxrate", str(video_rate), "-bufsize", str(max(10000, video_rate // 2)),
           "-pix_fmt", "yuv420p", *(["-c:a", "aac", "-b:a", str(audio_rate)] if has_audio else []),
           "-movflags", "+faststart", str(out)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, cwd=out.parent)
    event("rendering")
    try:
        for rendered in timeline_frames(surface, scenes, times, fps, frame_count, draw_scene, rgba):
            # Keep the HD NumPy frame alive while writing directly to FFmpeg,
            # rather than allocating an additional 8 MiB copy for each frame.
            if rendered.flags.c_contiguous:
                proc.stdin.write(memoryview(rendered).cast("B"))
            else:
                proc.stdin.write(rendered.tobytes())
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
    verify_mp4(ffmpeg, out, frame_count, width, height, fps, times, has_audio, realism)
    verify_narration(ffmpeg, out, speech)
    event("verified", quality=quality, width=width, height=height, fps=fps, frames=frame_count,
          audio=has_audio, captions=has_captions, narration=bool(speech))


if __name__ == "__main__":
    main()
