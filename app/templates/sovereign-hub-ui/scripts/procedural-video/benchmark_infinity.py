"""Render the published fixture matrix and retain independently probed media."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import imageio_ffmpeg
import psutil

from benchmark_scenes import JOURNEY, KAZAKH, NEUTRON, SCENARIOS, STAR

SCRIPTS = Path(__file__).resolve().parent
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
CHILD_ENV = {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
             "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}


def monitored(command, cwd, log_path, stdin=None, deadline=260):
    launched = time.perf_counter()
    peak_rss = 0
    cpu_times = {}
    with log_path.open("wb") as stream:
        process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE if stdin is not None else None,
                                   stdout=stream, stderr=subprocess.STDOUT, env=CHILD_ENV)
        root = psutil.Process(process.pid)
        if stdin is not None:
            process.stdin.write(stdin)
            process.stdin.close()
        try:
            while process.poll() is None:
                rss = 0
                for task in (root, *root.children(recursive=True)):
                    try:
                        rss += task.memory_info().rss
                        elapsed = task.cpu_times()
                        cpu_times[task.pid] = elapsed.user + elapsed.system
                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                        continue
                peak_rss = max(peak_rss, rss)
                if time.perf_counter() - launched > deadline:
                    raise TimeoutError("Media task exceeded its benchmark deadline")
                time.sleep(.10)
        finally:
            if process.poll() is None:
                for child in root.children(recursive=True):
                    child.kill()
                root.kill()
                process.wait()
    if process.returncode:
        raise RuntimeError("\n".join(log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-12:]))
    return {"seconds": round(time.perf_counter() - launched, 3), "sampledCpuSeconds": round(sum(cpu_times.values()), 3),
            "peakRssMiB": round(peak_rss / 1048576, 1)}


def setup_voice(args, directory, scenes, locale):
    segments = [
        {"file": f"voice-{index}.wav", "scene": index, "text": scene["narration"]}
        for index, scene in enumerate(scenes) if "narration" in scene
    ]
    if locale == "kk-KZ":
        if not args.kazakh_model or not args.kazakh_python:
            raise ValueError("Provide the installed Kazakh Kokoro model and its Python interpreter")
        provider, model, python = "kokoro-kk", args.kazakh_model, args.kazakh_python
        name = "km_m1"
    else:
        if not args.piper_dir:
            raise ValueError("Provide the two installed Piper models via --piper-dir")
        name = "en-US-female" if locale == "en-US" else "ru-RU-male"
        provider, model, python = "piper", args.piper_dir / (name + ".onnx"), Path(sys.executable)
    request = {"provider": provider, "model": str(model), "pace": 1.0, "segments": segments}
    metrics = monitored([str(python), str(SCRIPTS / "motion_voice_worker.py")], directory,
                        directory / "narration.log", json.dumps(request, ensure_ascii=False).encode("utf-8"), deadline=85)
    return {"locale": locale, "provider": provider, "voice": name, "captions": "cinematic", "segments": segments}, metrics


def inspect(path, duration, expected_size, fps, audio_required):
    result = subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-show_streams", "-of", "json", str(path)])
    streams = json.loads(result)["streams"]
    video = next(stream for stream in streams if stream["codec_type"] == "video")
    audio = next((stream for stream in streams if stream["codec_type"] == "audio"), None)
    assert (video["width"], video["height"]) == expected_size
    assert video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p"
    assert video["avg_frame_rate"] == f"{fps}/1"
    assert int(video["nb_read_frames"]) == fps * duration and abs(float(video["duration"]) - duration) < .001
    assert bool(audio) == audio_required
    if audio:
        assert audio["codec_name"] == "aac" and abs(float(audio["duration"]) - duration) < .050
    data = path.read_bytes()
    assert data[4:8] == b"ftyp" and 0 <= data.index(b"moov") < data.index(b"mdat")
    return {"width": video["width"], "height": video["height"], "fps": fps, "frames": int(video["nb_read_frames"]),
            "duration": float(video["duration"]), "video": video["codec_name"], "audio": audio and audio["codec_name"],
            "audioSeconds": audio and float(audio["duration"]), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def sound_levels(path):
    check = subprocess.run([FFMPEG, "-hide_banner", "-v", "info", "-i", str(path), "-vn", "-af", "volumedetect",
                            "-f", "null", os.devnull], capture_output=True, check=True)
    result = check.stderr.decode(errors="replace")
    peak = float(re.search(r"max_volume: ([\d.-]+) dB", result)[1])
    mean = float(re.search(r"mean_volume: ([\d.-]+) dB", result)[1])
    assert -33 < mean < -7 and peak < 0
    return {"peakDbFS": peak, "meanDbFS": mean}


def contact_sheet(path, duration, directory):
    interval = duration / 6
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(path), "-vf",
                    f"fps=1/{interval},scale=320:-2,tile=3x2:padding=9:margin=9:color=0x121624",
                    "-frames:v", "1", str(directory / "storyboard.jpg")], check=True)


def verify_subtitles(directory, duration):
    srt_file = directory / "motion.srt"
    captions = srt_file.read_text(encoding="utf-8")
    timing = re.findall(r"(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})", captions)
    assert len(timing) == 6

    def at(stamp):
        hour, minute, second = stamp.replace(",", ".").split(":")
        return int(hour) * 3600 + int(minute) * 60 + float(second)

    cues = [(at(start), at(end)) for start, end in timing]
    assert all(0 <= start < end <= duration for start, end in cues)
    assert all(first[1] <= next_cue[0] for first, next_cue in zip(cues, cues[1:]))
    assert (directory / "motion.vtt").read_text(encoding="utf-8").startswith("WEBVTT")
    styled = (directory / "motion.ass").read_text(encoding="utf-8")
    assert styled.count("Dialogue:") == styled.count(r"{\fad(") == 6
    return cues


def run_case(directory, args, name, scenes, *, studio=False, locale=None, before=False, comparison=False):
    started = time.perf_counter()
    duration = 30 if studio or comparison else 6
    spec = {"duration": duration, "scenes": scenes, "audio": "cinematic", "maxBytes": 15_000_000 if studio else 900_000,
            "quality": "studio" if studio else "standard", "aspect": "16:9" if studio else "9:16"}
    speech = None
    if locale:
        spec["narration"], speech = setup_voice(args, directory, scenes, locale)
    spec_path = directory / "scene-program.json"
    spec_path.write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")
    video = directory / "malik-motion.mp4"
    renderer = args.renderer_before if before else SCRIPTS / "render.py"
    media = monitored([sys.executable, str(renderer), str(spec_path), str(video)], directory, directory / "render.log",
                      deadline=args.render_timeout if studio else 85)
    fps = 30 if studio else 12 if comparison else 18
    size = (1920, 1080) if studio else (432, 768) if comparison else (540, 960)
    final = inspect(video, duration, size, fps, True)
    final.update(sound_levels(video))
    if locale:
        final["sentenceCues"] = verify_subtitles(directory, duration)
    if studio or comparison:
        contact_sheet(video, duration, directory)
    elapsed = time.perf_counter() - started
    return {"case": name, "status": "pass", "scenes": len(scenes), "render": media, "speech": speech,
            "elapsedSeconds": round(elapsed, 3), "renderMsPerFrame": round(media["seconds"] * 1000 / final["frames"], 2),
            "media": final}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--piper-dir", type=Path)
    parser.add_argument("--kazakh-model", type=Path)
    parser.add_argument("--kazakh-python", type=Path)
    parser.add_argument("--renderer-before", type=Path)
    parser.add_argument("--set", choices=("matrix", "studio", "compare", "all"), default="all")
    parser.add_argument("--case", help="Run one case from the selected set and write a case-specific report")
    parser.add_argument("--render-timeout", type=int, default=420, help="Local Studio render deadline in seconds")
    args = parser.parse_args()
    if not 30 <= args.render_timeout <= 900:
        parser.error("--render-timeout must be between 30 and 900 seconds")
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=True)
    choices = []
    if args.set in ("studio", "all"):
        choices.extend([
            ("earth-to-galaxy", JOURNEY, {"studio": True}),
            ("english-star-birth", STAR, {"studio": True, "locale": "en-US"}),
            ("russian-neutron-stars", NEUTRON, {"studio": True, "locale": "ru-RU"}),
            ("kazakh-future-tech", KAZAKH, {"studio": True, "locale": "kk-KZ"}),
        ])
    if args.set in ("matrix", "all"):
        choices.extend((name, scenes, {}) for name, scenes in SCENARIOS.items())
    if args.set in ("compare", "all") and args.renderer_before:
        choices.extend([
            ("compare-before", JOURNEY, {"before": True, "comparison": True}),
            ("compare-after", JOURNEY, {"comparison": True}),
        ])
    if args.case:
        choices = [choice for choice in choices if choice[0] == args.case]
        if not choices:
            parser.error("The selected set has no such case")
    measurements = []
    for name, scenes, options in choices:
        try:
            with tempfile.TemporaryDirectory(dir=root, prefix=".motion-benchmark-") as temporary:
                staging = Path(temporary)
                result = run_case(staging, args, name, scenes, **options)
                published = root / name
                published.mkdir(exist_ok=True)
                for artifact in staging.iterdir():
                    artifact.replace(published / artifact.name)
        except Exception as error:
            result = {"case": name, "status": "fail", "error": str(error)}
        measurements.append(result)
        data = json.dumps(measurements, ensure_ascii=False, indent=2)
        (root / ("metrics-" + (args.case or args.set) + ".json")).write_text(data + "\n", encoding="utf-8")
        print(json.dumps(result, ensure_ascii=True), flush=True)
    return 0 if measurements and all(result["status"] == "pass" for result in measurements) else 1


if __name__ == "__main__":
    raise SystemExit(main())
