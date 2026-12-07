"""Malik Montage renderer.

    python montage_render.py render JOB.json OUT_DIR
    python montage_render.py analyze FILES.json

Rules (see docs/malik-montage.md): one encoded file per scene with identical
size, fps and codec settings; a scene is written to *.tmp.mp4 and renamed only
after FFmpeg exits 0; scenes are joined with the concat demuxer and -c copy;
sound is added with -c:v copy; transitions live inside the incoming scene's
file; an unchanged scene is reused from the previous render by content hash.
"""
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import skia

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import montage_sound as sound  # noqa: E402
from montage_visual import (MOVES, TRANSITIONS, Captions, Look, Particles, PhotoLayer, Progress,  # noqa: E402
                            SceneText, TitleLayer, Transition, VideoLayer, Watermark)

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
MAX_SCENES = 24
MAX_TOTAL = 90.


def event(stage, **fields):
    print(json.dumps({"stage": stage, **fields}, ensure_ascii=False), flush=True)


def probe(path):
    err = subprocess.run([FFMPEG, "-hide_banner", "-nostdin", "-i", str(path)], capture_output=True, text=True).stderr
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", err)
    dur = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0.
    v = re.search(r"Stream #\S+.*?Video: (\w+)[^\n]*?, (\d{2,5})x(\d{2,5})[^\n]*?(?:, ([\d.]+) fps)?", err)
    a = re.search(r"Stream #\S+.*?Audio: (\w+)", err)
    rotate = re.search(r"rotate\s*:\s*(-?\d+)", err) or re.search(r"rotation of (-?[\d.]+)", err)
    w, h = (int(v[2]), int(v[3])) if v else (0, 0)
    if rotate and abs(int(float(rotate[1]))) % 180 == 90:
        w, h = h, w
    return {"duration": dur, "video": bool(v), "codec": v[1] if v else None, "width": w, "height": h,
            "fps": float(v[4]) if v and v[4] else 0., "audio": bool(a)}


# --------------------------------------------------------------- analysis ----
def analyze(files):
    out = []
    for f in files:
        path = Path(f["path"])
        info = probe(path)
        item = {"path": str(path), **info}
        if info["video"] and info["duration"] > 0.2:
            dur = info["duration"]
            n = int(min(24, max(4, dur * 2)))
            raw = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-i", str(path), "-vf",
                                  f"fps={n / dur:.4f},scale=64:64,format=gray", "-frames:v", str(n), "-f", "rawvideo", "-"],
                                 capture_output=True, timeout=120).stdout
            frames = np.frombuffer(raw, np.uint8).reshape(-1, 64, 64).astype(np.float32) if raw else np.zeros((0, 64, 64))
            if len(frames) > 1:
                energy = np.abs(np.diff(frames, axis=0)).mean((1, 2))
                gx = np.abs(np.diff(frames, axis=2)).mean((0, 1))
                cx = float((gx * np.arange(63)).sum() / max(1e-6, gx.sum()) / 63)
                item["interestX"] = min(.8, max(.2, cx))
                item["energy"] = [round(float(e), 2) for e in energy]
                item["energyStep"] = dur / n
            if info["audio"]:
                item["silences"] = [[round(s, 2), round(e, 2)] for s, e in sound.silences(FFMPEG, path)]
        out.append(item)
    print(json.dumps(out, ensure_ascii=False))


# ----------------------------------------------------------------- scenes ----
def scene_hash(job, i, scene, prev, start, total):
    keys = {k: job.get(k) for k in ("width", "height", "fps", "look", "watermark", "captions", "progress", "maxBytes")}
    data = {"v": 3, "scene": scene, "prev": prev if scene["transition"]["type"] not in ("cut", "match_cut") else None,
            "job": keys, "time": [start, total] if job.get("progress") else None,
            "files": [_file_sig(job, s) for s in (scene, prev) if s]}
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]


def _file_sig(job, scene):
    src = scene.get("source") or {}
    f = src.get("file")
    if not f:
        return None
    p = Path(job["_dir"]) / f
    try:
        st = p.stat()
        return [f, st.st_size, int(st.st_mtime)]
    except OSError:
        return [f, 0, 0]


class SceneRuntime:
    def __init__(self, job, scene, index, work):
        self.job, self.scene, self.index, self.work = job, scene, index, Path(work)
        self.W, self.H, self.fps = job["width"], job["height"], job["fps"]
        self.layer = None
        look = job.get("look") or {}
        self.accent = look.get("accent") or "FFD400"
        self.text = SceneText(scene.get("text") or {}, self.W, self.H, self.accent) if scene.get("text") else None

    def build(self):
        if self.layer is not None:
            return
        src = self.scene["source"]
        d = Path(self.job["_dir"])
        kind = src["type"]
        if kind == "image":
            self.layer = PhotoLayer(d / src["file"], self.W, self.H, src.get("fit", "smart"))
        elif kind == "video":
            dur = self.scene["duration"] + .7
            speed = float(src.get("speed", 1) or 1)
            need = dur * max(speed, 1.6 if src.get("ramp") else speed)
            start = float(src.get("start", 0))
            end = min(float(src.get("sourceDuration", start + need)), start + need)
            self.src_len = max(.1, end - start)
            self.layer = VideoLayer(FFMPEG, d / src["file"], self.W, self.H, start, end,
                                    self.work / f"frames-{self.index}", src.get("fit", "smart"),
                                    float(src.get("interestX", .5)), self.fps, src.get("freeze"))
        else:
            self.layer = TitleLayer(self.W, self.H, src.get("colors") or [], self.index + 1, src.get("background", "glow"))

    def source_time(self, local):
        src = self.scene["source"]
        speed = float(src.get("speed", 1) or 1)
        if src.get("ramp"):
            # Speed ramp: normal -> slow motion -> fast, integrated for a continuous time map.
            d = self.scene["duration"]
            u = local / d
            a = min(u, .35) + max(0, min(u, .7) - .35) * .35 + max(0, u - .7) * 1.6
            t = a * d
        else:
            t = local * speed
        if src.get("reverse"):
            t = max(0., self.src_len - t)
        return t

    def draw(self, c, local, frame_index, total_time_unused=None):
        self.build()
        sc = self.scene
        cam = sc.get("camera") or {}
        move, strength = cam.get("move", "zoom_in"), float(cam.get("strength", .12))
        d = sc["duration"]
        u = local / d
        shakes = cam.get("shake") or []
        src = sc["source"]
        if src["type"] == "image":
            self.layer.draw(c, move, strength, u, local + self.index * 3.1, shakes)
        elif src["type"] == "video":
            self.layer.draw(c, self.source_time(local), self.fps, move, strength, u, local, shakes)
        else:
            self.layer.draw(c, u, local + self.index * 2)
        if self.particles:
            self.particles.draw(c, local + self.index * 5)
        self.look.draw(c, frame_index)
        if self.text:
            self.text.draw(c, local, d)

    def release(self):
        self.layer = None


def plan_timing(job, work):
    """Voice drives shot length; cuts then snap to the music beat grid."""
    scenes = job["scenes"]
    fps = job["fps"]
    voices = {}
    for i, sc in enumerate(scenes):
        v = sc.get("voice")
        if v and v.get("file"):
            p = Path(job["_dir"]) / v["file"]
            try:
                samples = sound.load_wav(p)
            except (ValueError, OSError, EOFError) as error:
                event("warning", message=f"voice {i + 1}: {error}")
                continue
            voices[i] = samples
            sc["duration"] = max(float(sc["duration"]), len(samples) / sound.RATE + .55)
        sc["duration"] = max(1.0, min(14., float(sc["duration"])))
    durations = [sc["duration"] for sc in scenes]
    total = sum(durations)
    music = None
    beats = []
    if job.get("music"):
        music = sound.score(total, job["music"].get("mood", "cinematic"), int(job["music"].get("seed", 1)))
        beats = sound.detect_beats(music)
        snapped = sound.snap_cuts(durations, beats, total)
        # A user's clip must never be stretched past its own footage to hit a beat.
        clips_ok = all(snapped[i] <= durations[i] + 1e-3 for i, sc in enumerate(scenes) if sc["source"]["type"] == "video")
        if clips_ok and all(snapped[i] >= len(voices[i]) / sound.RATE + .35 for i in voices):
            durations = snapped
    frames = [max(int(fps), int(round(d * fps))) for d in durations]
    for sc, n in zip(scenes, frames):
        sc["frames"] = n
        sc["duration"] = n / fps
    total = sum(frames) / fps
    if music is not None and abs(len(music) / sound.RATE - total) > 1e-3:
        music = sound.score(total, job["music"].get("mood", "cinematic"), int(job["music"].get("seed", 1)))
    return voices, music, list(beats), total


def encoder(out_tmp, job, video_rate):
    W, H, fps = job["width"], job["height"], job["fps"]
    pix = "bgra" if skia.Surface(4, 4).imageInfo().colorType() == skia.ColorType.kBGRA_8888_ColorType else "rgba"
    return subprocess.Popen([
        FFMPEG, "-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pixel_format", pix, "-video_size", f"{W}x{H}",
        "-framerate", str(fps), "-i", "pipe:0", "-an", "-c:v", "libx264", "-preset", "veryfast", "-tune", "film",
        "-crf", "21", "-maxrate", str(video_rate), "-bufsize", str(video_rate), "-g", str(fps * 2),
        "-pix_fmt", "yuv420p", "-r", str(fps), "-video_track_timescale", str(fps * 512), "-threads", "2",
        "-f", "mp4", str(out_tmp)], stdin=subprocess.PIPE)


def render(job_path, out_dir):
    started = time.time()
    job = json.loads(Path(job_path).read_text(encoding="utf-8"))
    out = Path(out_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)
    job["_dir"] = str(Path(job.get("assets") or Path(job_path).parent))
    W, H, fps = int(job["width"]), int(job["height"]), int(job["fps"])
    if not (240 <= W <= 1920 and 240 <= H <= 1920 and fps in (24, 25, 30)):
        raise ValueError("MONTAGE_SPEC: invalid size or fps")
    scenes = job["scenes"]
    if not 1 <= len(scenes) <= MAX_SCENES:
        raise ValueError("MONTAGE_SPEC: 1-24 scenes")
    for sc in scenes:
        tr = sc.setdefault("transition", {"type": "cut", "duration": 0})
        if tr.get("type") not in TRANSITIONS:
            tr["type"] = "crossfade"
        tr["duration"] = max(0., min(1.2, float(tr.get("duration", .4))))
        cam = sc.setdefault("camera", {"move": "zoom_in", "strength": .12})
        if cam.get("move") not in MOVES:
            cam["move"] = "zoom_in"
    scenes[0]["transition"] = {"type": "cut", "duration": 0}
    work = out / "work"
    work.mkdir(exist_ok=True)
    event("timing")
    voices, music, beats, total = plan_timing(job, work)
    if total > MAX_TOTAL:
        raise ValueError(f"MONTAGE_SPEC: {total:.0f}s exceeds {MAX_TOTAL:.0f}s")
    starts = np.concatenate([[0], np.cumsum([sc["frames"] for sc in scenes])]) / fps
    # Bit budget: the whole file must fit maxBytes; audio first.
    max_bytes = int(job.get("maxBytes", 900_000))
    audio_rate = int(job.get("audioBitrate", 96_000))
    video_rate = int(max(180_000, (max_bytes * 8 * .9 - audio_rate * total) / total))
    look = job.get("look") or {}
    shared_look = Look(W, H, look.get("grade", "teal_orange"), float(look.get("vignette", .45)), float(look.get("grain", .03)), bool(look.get("letterbox")))
    particles = Particles(look["particles"], W, H) if look.get("particles") in ("dust", "sparks", "snow", "stars") else None
    runtimes = [SceneRuntime(job, sc, i, work) for i, sc in enumerate(scenes)]
    for rt in runtimes:
        rt.look, rt.particles = shared_look, particles
    # Captions from voice word timings (scene-relative -> absolute).
    words = []
    breaks = []
    for i, sc in enumerate(scenes):
        before = len(words)
        v = sc.get("voice") or {}
        offset = starts[i] + .2
        if i in voices:
            given = v.get("words")
            side = (Path(job["_dir"]) / v["file"]).with_suffix(".words.json")
            if not given and side.is_file():
                try:
                    given = json.loads(side.read_text(encoding="utf-8"))
                except (ValueError, OSError):
                    given = None
            if given:
                words += [(offset + float(a), offset + float(b), str(w)) for a, b, w in given]
            else:
                words += sound.estimate_words(voices[i], v.get("text", ""), offset)
        elif sc.get("clipWords"):
            words += [(starts[i] + float(a), starts[i] + float(b), str(w)) for a, b, w in sc["clipWords"] if float(a) < sc["duration"]]
        elif sc.get("caption"):
            text = sc["caption"]
            ws = text.split()
            span = (sc["duration"] - .4) / max(1, len(ws))
            words += [(starts[i] + .2 + k * span, starts[i] + .2 + (k + 1) * span, w) for k, w in enumerate(ws)]
        if len(words) > before:
            breaks.append(words[before][0])
    cap = job.get("captions") or {}
    captions = Captions(words, W, H, cap.get("style", "tiktok"), look.get("highlight", "FFD400"), cap.get("position", "bottom"), breaks) if cap and cap.get("style") != "none" and words else None
    wm = job.get("watermark")
    watermark = Watermark(wm, W, H, Path(job["_dir"]) / wm["logo"] if wm and wm.get("logo") else None) if wm else None
    progress = Progress(W, H, look.get("accent", "FFD400")) if job.get("progress") else None
    trans = Transition(W, H)
    reuse = job.get("reuse") or {}
    reuse_dir = Path(reuse["dir"]) if reuse.get("dir") else None
    previous_hashes = reuse.get("hashes") or {}
    manifest = {"hashes": {}, "rendered": [], "reused": []}
    main = skia.Surface(W, H)
    a_surf, b_surf = skia.Surface(W, H), skia.Surface(W, H)
    buf = np.empty((H, W, 4), np.uint8)
    info = skia.ImageInfo.MakeN32Premul(W, H)
    files = []
    clock = {"draw": 0., "overlay": 0., "pipe": 0.}
    frame_total = sum(sc["frames"] for sc in scenes)
    frames_done = 0
    for i, sc in enumerate(scenes):
        prev = scenes[i - 1] if i else None
        h = scene_hash(job, i, sc, prev, float(starts[i]), total)
        manifest["hashes"][str(i)] = h
        target = out / f"scene-{i:02d}-{h}.mp4"
        files.append(target)
        cached = reuse_dir / f"scene-{i:02d}-{previous_hashes.get(str(i))}.mp4" if reuse_dir and previous_hashes.get(str(i)) == h else None
        if cached is None and reuse_dir:
            matches = list(reuse_dir.glob(f"scene-*-{h}.mp4"))
            cached = matches[0] if matches else None
        if cached is None and target.exists():
            cached = target  # same content hash already rendered into this folder
        if cached and cached.exists():
            if cached.resolve() != target.resolve():
                shutil.copyfile(cached, target)
            manifest["reused"].append(i)
            frames_done += sc["frames"]
            event("frames", scene=i, scenes=len(scenes), done=frames_done, total=frame_total, reused=True)
            continue
        rt = runtimes[i]
        prt = runtimes[i - 1] if i else None
        tmp = out / f"scene-{i:02d}-{h}.tmp.mp4"
        enc = encoder(tmp, job, video_rate)
        tr = sc["transition"]
        tframes = int(round(tr["duration"] * fps)) if prt and tr["type"] not in ("cut", "match_cut") else 0
        try:
            for f in range(sc["frames"]):
                local = f / fps
                gt = starts[i] + local
                c = main.getCanvas()
                t0 = time.perf_counter()
                if f < tframes:
                    for surf, runtime, lt in ((a_surf, prt, prt.scene["duration"] + local), (b_surf, rt, local)):
                        cc = surf.getCanvas()
                        cc.clear(skia.ColorBLACK)
                        runtime.draw(cc, lt, frames_done + f)
                    c.clear(skia.ColorBLACK)
                    trans.compose(c, tr["type"], (f + .5) / tframes, a_surf.makeImageSnapshot(), b_surf.makeImageSnapshot())
                else:
                    c.clear(skia.ColorBLACK)
                    rt.draw(c, local, frames_done + f)
                t1 = time.perf_counter()
                if captions:
                    captions.draw(c, gt)
                if progress:
                    progress.draw(c, gt, total)
                if watermark:
                    watermark.draw(c, gt)
                t2 = time.perf_counter()
                main.readPixels(info, buf, W * 4, 0, 0)
                enc.stdin.write(buf.tobytes())
                clock["draw"] += t1 - t0
                clock["overlay"] += t2 - t1
                clock["pipe"] += time.perf_counter() - t2
                if f % 15 == 0:
                    event("frames", scene=i, scenes=len(scenes), done=frames_done + f, total=frame_total)
            enc.stdin.close()
            if enc.wait() != 0:
                raise RuntimeError(f"MONTAGE_ENCODE: scene {i + 1}")
        except BaseException:
            enc.kill()
            enc.wait()
            tmp.unlink(missing_ok=True)
            raise
        os.replace(tmp, target)
        manifest["rendered"].append(i)
        frames_done += sc["frames"]
        if prt:
            prt.release()
    for rt in runtimes:
        rt.release()
    # Join scenes without re-encoding.
    event("joining")
    listing = out / "concat.txt"
    listing.write_text("".join(f"file '{p.name}'\n" for p in files), encoding="utf-8")
    joined = out / "joined.tmp.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy",
                    "-movflags", "+faststart", str(joined)], check=True, capture_output=True, timeout=120, cwd=out)
    # Sound: voices, the user's own clip audio, SFX and ducked music, then loudness.
    event("audio")
    voice_tracks = [(starts[i] + .2, voices[i]) for i in voices]
    clips, sfx = [], []
    for i, sc in enumerate(scenes):
        src = sc["source"]
        if src["type"] == "video" and sc.get("keepAudio") and not src.get("reverse") and not src.get("ramp"):
            pcm = sound.clip_audio(FFMPEG, Path(job["_dir"]) / src["file"], float(src.get("start", 0)), sc["duration"], float(src.get("speed", 1) or 1))
            if pcm is not None:
                clips.append((starts[i], pcm, .85 if i not in voices else .3))
        for name in sc.get("sfx") or []:
            if name == "whoosh":
                sfx.append((starts[i] - .22, sound.whoosh(), .28))
            elif name == "impact":
                sfx.append((starts[i], sound.impact(), .35))
            elif name == "riser":
                sfx.append((starts[i] - 1.2, sound.riser(), .22))
    pcm = sound.mix(total, music, voice_tracks, clips, sfx)
    raw_wav, norm_wav = out / "mix.wav", out / "mix-norm.wav"
    sound.write_wav(raw_wav, pcm)
    sound.loudnorm(FFMPEG, raw_wav, norm_wav, float(job.get("loudness", -14)), -1.)
    final_tmp = out / "montage.tmp.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-y", "-i", str(joined), "-i", str(norm_wav), "-map", "0:v:0", "-map", "1:a:0",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", str(audio_rate), "-ar", "48000", "-t", f"{total:.3f}",
                    "-movflags", "+faststart", str(final_tmp)], check=True, capture_output=True, timeout=120)
    if final_tmp.stat().st_size > max_bytes:
        # Over budget: one bounded re-encode of the joined picture, sound copied.
        event("shrinking")
        rate = int(max(120_000, (max_bytes * 8 * .86 - audio_rate * total) / total))
        shrink = out / "shrink.tmp.mp4"
        subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-y", "-i", str(final_tmp), "-map", "0", "-c:v", "libx264", "-preset", "veryfast",
                        "-b:v", str(rate), "-maxrate", str(rate), "-bufsize", str(rate), "-pix_fmt", "yuv420p", "-c:a", "copy",
                        "-movflags", "+faststart", str(shrink)], check=True, capture_output=True, timeout=240)
        os.replace(shrink, final_tmp)
    final = out / "montage.mp4"
    os.replace(final_tmp, final)
    joined.unlink(missing_ok=True)
    # Captions files.
    if words:
        groups = Captions(words, W, H, "minimal", breaks=breaks).groups
        srt, vtt = [], ["WEBVTT", ""]
        for n, g in enumerate(groups, 1):
            a, b = g[0][0], g[-1][1]
            line = " ".join(w[2] for w in g)
            srt += [str(n), f"{_ts(a)} --> {_ts(b)}", line, ""]
            vtt += [f"{_ts(a, '.')} --> {_ts(b, '.')}", line, ""]
        (out / "montage.srt").write_text("\n".join(srt) + "\n", encoding="utf-8")
        (out / "montage.vtt").write_text("\n".join(vtt) + "\n", encoding="utf-8")
    event("verifying")
    report = verify(final, W, H, fps, total, max_bytes)
    report.update(seconds=round(time.time() - started, 1), scenes=len(scenes), rendered=manifest["rendered"],
                  reused=manifest["reused"], beats=len(beats), voiceScenes=sorted(voices), words=len(words),
                  durations=[round(sc["duration"], 3) for sc in scenes],
                  msPerFrame={k: round(v * 1000 / max(1, len(manifest["rendered"]) and frame_total), 1) for k, v in clock.items()})
    # Preview: the busiest moment of the first shot, after its title lands.
    t0 = min(scenes[0]["duration"] * .6, 1.4)
    subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-y", "-ss", f"{t0:.2f}", "-i", str(final), "-frames:v", "1", str(out / "preview.jpg")],
                   capture_output=True, timeout=60)
    (out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
    for stale in out.glob("scene-*.mp4"):
        if stale not in files:
            stale.unlink(missing_ok=True)
    shutil.rmtree(work, ignore_errors=True)
    raw_wav.unlink(missing_ok=True)
    norm_wav.unlink(missing_ok=True)
    event("verified", **report)


def _ts(seconds, sep=","):
    ms = int(round(seconds * 1000))
    s, ms = divmod(ms, 1000)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def verify(path, W, H, fps, total, max_bytes):
    info = probe(path)
    size = path.stat().st_size
    if not info["video"] or not info["audio"]:
        raise RuntimeError("MONTAGE_VERIFY: missing video or audio stream")
    if (info["width"], info["height"]) != (W, H):
        raise RuntimeError("MONTAGE_VERIFY: wrong size")
    if abs(info["duration"] - total) > .25:
        raise RuntimeError(f"MONTAGE_VERIFY: duration {info['duration']:.2f} != {total:.2f}")
    if size > max_bytes:
        raise RuntimeError("MONTAGE_VERIFY: file exceeds the delivery budget")
    raw = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-xerror", "-i", str(path), "-map", "0:v:0", "-vf", "scale=32:56,format=gray",
                          "-f", "rawvideo", "-"], capture_output=True, timeout=180)
    if raw.returncode:
        raise RuntimeError("MONTAGE_VERIFY: video does not decode")
    frames = np.frombuffer(raw.stdout, np.uint8).reshape(-1, 32 * 56)
    if abs(len(frames) - round(total * fps)) > 2:
        raise RuntimeError("MONTAGE_VERIFY: frame count mismatch")
    blank = np.flatnonzero((frames.std(1) < 1.0) & ((frames.mean(1) < 5) | (frames.mean(1) > 250)))
    if blank.size:
        raise RuntimeError(f"MONTAGE_VERIFY: blank frame at {blank[0] / fps:.2f}s")
    lufs, peak = sound.measure_loudness(FFMPEG, path)
    return {"width": W, "height": H, "fps": fps, "duration": round(info["duration"], 3), "bytes": size,
            "frames": int(len(frames)), "lufs": lufs, "truePeak": peak, "audio": True}


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "analyze":
        analyze(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    elif len(sys.argv) >= 4 and sys.argv[1] == "render":
        render(sys.argv[2], sys.argv[3])
    else:
        print("usage: montage_render.py render JOB OUT | analyze FILES", file=sys.stderr)
        sys.exit(2)
