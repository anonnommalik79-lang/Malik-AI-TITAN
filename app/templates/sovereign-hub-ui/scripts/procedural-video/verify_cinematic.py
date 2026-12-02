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

from render import DRAW_W, DRAW_H, frame, inspect_frames

def scenes_for(kind, count):
    return [
        {"kind": kind, "caption": "Shot " + str(shot + 1), "shot": shot,
         **({"labels": ["Neptune orbit", "Orbits enlarged"]} if kind == "ton" and shot == 4 else {})}
        for shot in range(count)
    ]

def run():
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    renderer = Path(__file__).with_name("render.py")
    with tempfile.TemporaryDirectory(prefix="motion-release-") as temp:
        root = Path(temp)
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
