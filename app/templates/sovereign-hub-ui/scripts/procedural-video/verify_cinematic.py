"""Release gate: actual Skia frames, H.264/AAC encoding and full decoding."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import skia

from render import DRAW_W, DRAW_H, frame, inspect_frames, verify_mp4
from motion_timeline import draw_in_caption
from motion_audio import RATE, music

def scenes_for(kind, count):
    return [
        {"kind": kind, "caption": "Shot " + str(shot + 1), "shot": shot,
         **({"labels": ["Neptune orbit", "Orbits enlarged"]} if kind == "ton" and shot == 4 else {})}
        for shot in range(count)
    ]

def verify_transition_and_captions(ff, renderer, root):
    surface = skia.Surface(360, 640)
    canvas = surface.getCanvas()
    canvas.scale(.5, .5)
    canvas.clear(skia.ColorBLACK)
    draw_in_caption(canvas, "ШИРОКИЙ ЗАГОЛОВОК " * 5, 720, 1280)
    rgb = surface.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)
    y, x = np.where(rgb[:, :, 0] > 200)
    assert len(x) > 150 and x.min() > 28 and x.max() < 332 and y.min() > 460 and y.max() < 550, "Title falls outside the readable safe area"

    raw = root / "dissolve.json"
    artifact = root / "dissolve.mp4"
    raw.write_text(json.dumps({"duration": 4, "scenes": [
        {"kind": "storyboard", "caption": "First scene", "background": "2F6088", "transition": "fade", "cutSound": "breath",
         "objects": [{"type": "circle", "x": .23, "toX": .67, "y": .46, "w": .36, "h": .4, "color": "B9E8FF"}]},
        {"kind": "storyboard", "caption": "Second scene", "background": "BF543E",
         "objects": [{"type": "rect", "x": .58, "toX": .28, "y": .48, "w": .42, "h": .38, "color": "FFD2AA"}]},
    ]}))
    subprocess.run([sys.executable, str(renderer), str(raw), str(artifact)], check=True, timeout=20)
    decoded = subprocess.check_output([ff, "-v", "error", "-i", str(artifact), "-vf",
        "scale=48:80:flags=area,format=gray", "-f", "rawvideo", "-"])
    frames = np.frombuffer(decoded, dtype=np.uint8).reshape(72, -1).astype(np.int16)
    during = frames[31:42]
    scene_floor = min(frames[29].mean(), frames[45].mean())
    assert during.mean(axis=1).min() >= scene_floor - 6, "Transition dipped to dark instead of blending shots"
    assert np.abs(np.diff(during, axis=0)).mean(axis=1).max() < 13, "Transition has a visible step in luminance"

    audio = subprocess.check_output([ff, "-v", "error", "-i", str(artifact), "-map", "0:a:0",
                                     "-ar", str(RATE), "-ac", "1", "-f", "s16le", "-"])
    mix = np.frombuffer(audio, "<i2").astype(float) / 32768
    at_cut = slice(round(1.97 * RATE), round(2.03 * RATE))
    baseline = music(4, "ambient", [2])
    assert np.linalg.norm(mix[at_cut]) < .25 * np.linalg.norm(baseline[at_cut]), "Cut breath missing from the encoded MP4"
    assert np.linalg.norm(mix[RATE:RATE+RATE//4]) > 2, "Music outside the cut breath unexpectedly silent"

    # A valid MP4 with the right dimensions, timing and audio can STILL ship a
    # single blank frame in the middle. Exercise the real production gate.
    fault = root / "one-black-frame.mp4"
    source = b"".join(bytes([80, 90, 100]) * (64 * 64) if n != 5 else bytes(64 * 64 * 3) for n in range(10))
    subprocess.run([ff, "-v", "error", "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", "64x64",
        "-framerate", "10", "-i", "pipe:0", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
        "-t", "1", "-threads", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(fault)],
        input=source, check=True, timeout=12)
    try:
        verify_mp4(ff, fault, 10, 64, 64, 10, [0, 1])
    except ValueError as error:
        assert "encoded frame 6" in str(error), error
    else:
        raise AssertionError("Single black encoded frame escaped the release gate")
    print("PASS decoded dissolve and score breath, caption safe area, and rejection of one black encoded frame", flush=True)


def run():
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    renderer = Path(__file__).with_name("render.py")
    with tempfile.TemporaryDirectory(prefix="motion-release-") as temp:
        root = Path(temp)
        verify_transition_and_captions(ff, renderer, root)
        for kind, count, duration in [
            ("ton", 6, 30), ("magnetar", 3, 15), ("football", 3, 8),
            ("orbit", 3, 8), ("wave", 3, 8), ("ad", 3, 8)
        ]:
            scenes = scenes_for(kind, count)
            surface = skia.Surface(DRAW_W, DRAW_H)
            times = np.linspace(0, duration, count + 1)
            inspect_frames(surface, scenes, times, root / "preview.png")
            print("PASS actual artwork QA:", kind, count, "shots", flush=True)
        # Exercise the exact local program produced by the TypeScript director.
        node_code = """import { localMotionProgram } from './lib/media/motion-fallback.ts';
const prompt = 'Создай видео кодом: развитие цивилизации, первобытное поселение, древний город, средневековый замок, промышленная революция, современный мегаполис и футуристический город будущего';
const program = localMotionProgram(prompt);
if (!program || program.scenes.length !== 6) throw Error('missing six city scenes');
console.log(JSON.stringify({...program,duration:30,maxBytes:900000}));"""
        city = json.loads(subprocess.check_output(["node","--experimental-strip-types","--no-warnings","--input-type=module","-e",node_code],text=True))
        city_spec = root / "city.json"
        city_output = root / "city.mp4"
        city_spec.write_text(json.dumps(city))
        subprocess.run([sys.executable,str(renderer),str(city_spec),str(city_output)],check=True,timeout=120)
        assert 1024 < city_output.stat().st_size <= 900000
        print("PASS real 30s local city evolution MP4 (six composed scenes)",flush=True)
        # Render the production duration, not a mock or a preview-only file.
        spec = root / "ton.json"
        output = root / "ton.mp4"
        spec.write_text(json.dumps({"duration": 30, "scenes": scenes_for("ton", 6), "audio": "cinematic", "maxBytes": 900000}))
        subprocess.run([sys.executable, str(renderer), str(spec), str(output)], check=True, timeout=120)
        assert 1024 < output.stat().st_size <= 900000
        reader = imageio_ffmpeg.read_frames(str(output))
        try:
            meta = next(reader)
            assert abs(meta["duration"] - 30) < .5, meta
            assert meta["fps"] == 12, meta
            assert len(next(reader)) == meta["size"][0] * meta["size"][1] * 3
        finally:
            reader.close()
        # Verify all six compositions in the encoded MP4, above title area.
        shots = []
        for i in range(6):
            data = subprocess.check_output([ff, "-v", "error", "-ss", str(i * 5 + 2.5), "-i", str(output),
                "-frames:v", "1", "-vf", "crop=iw:ih*0.74:0:0,scale=48:64,format=gray",
                "-f", "rawvideo", "-"])
            shot = np.frombuffer(data, dtype=np.uint8).astype(np.int16)
            assert shot.size == 48 * 64
            assert all(np.mean(np.abs(shot - earlier)) > 7 for earlier in shots), ("TON shot too similar", i + 1)
            shots.append(shot)
        # The full renderer has already decoded video and AAC. Check actual sound.
        sound = subprocess.check_output([ff, "-v", "error", "-i", str(output), "-map", "0:a:0", "-f", "s16le", "-"])
        assert any(sound), "Silent soundtrack"
        print("PASS real 30s cinematic MP4, 360 frames, six distinct encoded shots and AAC sound", flush=True)

if __name__ == "__main__":
    run()
