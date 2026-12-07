"""Malik Montage render gate: real Skia frames, per-scene H.264 files, concat -c copy,
sound with -c:v copy, -14 LUFS, captions, partial re-render and atomic writes.

    python scripts/montage/verify_montage.py
"""
import json
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import skia

HERE = Path(__file__).resolve().parent
RENDER = HERE / "montage_render.py"
FF = imageio_ffmpeg.get_ffmpeg_exe()


def photo(path, w, h, hue):
    s = skia.Surface(w, h)
    c = s.getCanvas()
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeLinear([(0, 0), (w, h)], [skia.ColorSetRGB(*hue), skia.ColorSetRGB(20, 24, 40)]))
    c.drawPaint(p)
    for i in range(14):
        c.drawCircle(w * (.1 + .06 * i), h * (.3 + .4 * ((i * 37) % 10) / 10), min(w, h) * .05 * (1 + i % 3), skia.Paint(Color=skia.ColorSetARGB(200, 255, 230 - i * 9, 120 + i * 8), AntiAlias=True))
    s.makeImageSnapshot().save(str(path), skia.kJPEG)


def speech(path, seconds=2.4):
    rate = 24000
    t = np.arange(int(seconds * rate)) / rate
    syllables = (np.sin(2 * np.pi * 4.2 * t) > -.2).astype(float) * (t % 1.2 < .95)
    pcm = .35 * syllables * np.sin(2 * np.pi * 180 * t) * (1 + .3 * np.sin(2 * np.pi * 3 * t))
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        w.writeframes((pcm * 32767).astype("<i2").tobytes())


def render(job, root, out):
    path = root / f"job-{out.name}.json"
    path.write_text(json.dumps(job), encoding="utf-8")
    result = subprocess.run([sys.executable, str(RENDER), "render", str(path), str(out)], capture_output=True, text=True, timeout=600)
    if result.returncode:
        raise AssertionError(result.stderr[-1500:])
    events = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
    return next(e for e in events if e["stage"] == "verified")


def run():
    with tempfile.TemporaryDirectory(prefix="montage-gate-") as tmp:
        root = Path(tmp)
        photo(root / "wide.jpg", 1600, 900, (255, 140, 60))
        photo(root / "tall.jpg", 900, 1600, (60, 160, 255))
        photo(root / "alt.jpg", 1200, 1200, (120, 255, 140))
        subprocess.run([FF, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30", "-f", "lavfi", "-i",
                        "sine=frequency=330:sample_rate=48000", "-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                        str(root / "clip.mp4")], check=True, capture_output=True, timeout=120)
        speech(root / "voice-1.wav")
        job = {
            "width": 540, "height": 960, "fps": 30, "maxBytes": 8_000_000, "audioBitrate": 96000, "assets": str(root),
            "look": {"grade": "teal_orange", "vignette": .4, "grain": .02, "particles": "dust", "accent": "FFD400", "highlight": "FFD400"},
            "captions": {"style": "tiktok", "position": "bottom"},
            "watermark": {"text": "Malik AI", "size": .22, "angle": -18, "opacity": .3, "position": "tile"},
            "music": {"mood": "energetic", "seed": 2}, "progress": True,
            "scenes": [
                {"source": {"type": "image", "file": "wide.jpg", "fit": "smart"}, "duration": 2.2, "camera": {"move": "zoom_in", "strength": .14, "shake": [.05]},
                 "text": {"title": "Проверка монтажа", "style": "kinetic", "position": "top"}, "caption": "Первая сцена с хуком", "transition": {"type": "cut"}, "sfx": ["impact"]},
                {"source": {"type": "image", "file": "tall.jpg", "fit": "cover"}, "duration": 2.0, "camera": {"move": "pan_left", "strength": .12},
                 "voice": {"file": "voice-1.wav", "text": "Голос диктора звучит здесь", "words": None}, "transition": {"type": "crossfade", "duration": .4}, "sfx": ["whoosh"]},
                {"source": {"type": "video", "file": "clip.mp4", "start": .5, "end": 4.5, "speed": 1.5, "fit": "smart", "interestX": .5, "sourceDuration": 5,
                            "freeze": {"at": 1.5, "hold": .5}}, "duration": 2.2, "camera": {"move": "static"}, "keepAudio": True,
                 "transition": {"type": "whip", "duration": .35}, "sfx": ["whoosh"]},
                {"source": {"type": "title", "background": "space"}, "duration": 2.0, "camera": {"move": "breathe"},
                 "text": {"counter": {"from": 0, "to": 100, "suffix": "%"}, "subtitle": "готово", "style": "minimal"}, "transition": {"type": "zoom_punch", "duration": .4}},
                {"source": {"type": "image", "file": "alt.jpg"}, "duration": 2.0, "camera": {"move": "parallax"}, "caption": "Финал",
                 "text": {"title": "Malik Montage", "style": "glow"}, "transition": {"type": "dip_black", "duration": .5}, "sfx": ["riser"]},
            ],
        }
        first = render(job, root, root / "out")
        out = root / "out"
        assert first["width"] == 540 and first["height"] == 960 and first["fps"] == 30, first
        assert abs(first["duration"] - sum(first["durations"])) < .1, first
        assert first["voiceScenes"] == [1] and first["words"] > 4, first
        assert -15.5 <= first["lufs"] <= -12.5, ("loudness", first["lufs"])
        assert first["truePeak"] <= -.5, ("true peak", first["truePeak"])
        assert first["rendered"] == [0, 1, 2, 3, 4] and not first["reused"]
        assert not list(out.glob("*.tmp.mp4")), "temporary scene files must never survive"
        assert len(list(out.glob("scene-*.mp4"))) == 5
        assert (out / "montage.srt").read_text(encoding="utf-8").count("-->") >= 2
        print("PASS full render: 5 scenes, image/video/title sources, voice, captions, -14 LUFS", flush=True)

        # Music only: every picture file is reused, sound is replaced with -c:v copy.
        job["music"]["seed"] = 3
        again = render(job, root, out)
        assert again["rendered"] == [] and again["reused"] == [0, 1, 2, 3, 4], again
        print("PASS music change re-renders no scenes", flush=True)

        # Replace scene 2: it and scene 3 (which cross-dissolves FROM it) are re-drawn.
        shutil.copyfile(root / "alt.jpg", root / "tall2.jpg")
        job["scenes"][1]["source"]["file"] = "tall2.jpg"
        job["reuse"] = {"dir": str(out)}
        third = render(job, root, out)
        assert third["rendered"] == [1, 2], third
        print("PASS replacing one scene re-renders only it and the transition after it", flush=True)

        bad = dict(job, fps=60)
        try:
            render(bad, root, root / "bad")
        except AssertionError as error:
            assert "MONTAGE_SPEC" in str(error)
        else:
            raise AssertionError("invalid fps must be refused")
        print("PASS invalid spec refused before any work", flush=True)


if __name__ == "__main__":
    run()
