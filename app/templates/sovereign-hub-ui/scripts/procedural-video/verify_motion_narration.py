"""Regression for the decoded MP4 speech gate, without a provider or model."""
from pathlib import Path
from tempfile import TemporaryDirectory
import math
import subprocess
import wave

import imageio_ffmpeg
import numpy as np
from motion_audio import RATE, mix_track, music, verify_narration


def wav(path, samples):
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        out.writeframes((samples * 32767).astype("<i2").tobytes())


def check_edit_accents():
    cut, fps = 3.98, 24
    prep = music(8, "cinematic", [cut], ["lead-in"], fps)
    hit = music(8, "cinematic", [cut], ["impact"], fps)
    breath = music(8, "cinematic", [cut], ["breath"], fps)
    # Non-rendered frame times cannot fire an impact early.
    edge = round(math.ceil(cut * fps) / fps * RATE)
    assert np.array_equal(hit[:edge - RATE], prep[:edge - RATE])
    assert np.max(np.abs(prep[edge-6000:edge-1500] - hit[edge-6000:edge-1500])) > .03
    # All named accents suppress the old generic click; it must not leak
    # between the planned cut and the first rendered frame of the next scene.
    assert np.max(np.abs(prep[edge-6:edge] - hit[edge-6:edge])) < .0001
    assert np.max(np.abs(prep[edge+250:edge+4000] - hit[edge+250:edge+4000])) > .04
    assert np.linalg.norm(breath[edge-900:edge+900]) < .25 * np.linalg.norm(prep[edge-900:edge+900])
    assert not np.any(music(8, "silent", [cut], ["impact"], fps))
    legacy = music(8, "cinematic", [cut])
    assert np.array_equal(legacy, music(8, "cinematic", [cut], [None], fps))
    for name in ("lead-in", "impact", "breath"):
        small = music(4, "cinematic", [1.98, 2.02], [name, name], 24)
        assert np.all(np.isfinite(small)) and len(small) == 4 * RATE
    print("PASS bounded lead-in, frame-aligned impact, score-only breath, and unchanged silence/legacy defaults")


def main():
    check_edit_accents()
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    with TemporaryDirectory() as dir:
        root = Path(dir)
        track = {"provider": "piper", "captions": "none", "segments": [
            {"scene": 0, "text": "Первый кадр", "file": "voice-0.wav"},
            {"scene": 1, "text": "Второй кадр", "file": "voice-1.wav"},
        ]}
        t = np.arange(2 * RATE) / RATE
        for shot in range(2):
            # Deterministic phoneme-like band-limited fixture; not real TTS.
            carrier = np.sin(2 * np.pi * (173 + 53 * shot) * t)
            formant = .23 * np.sin(2 * np.pi * (689 + 211 * shot) * t)
            wav(root / f"voice-{shot}.wav", .17 * (carrier + formant) * np.sin(np.pi * (t + .02)) ** 2)
        ref = root / "mix.wav"
        cues, speech = mix_track(ffmpeg, ref, 8, [0, 4, 8], "cinematic", track)
        assert len(cues) == len(speech) == 2
        mp4 = root / "out.mp4"

        def encode(src):
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=64x64:r=24:d=8",
                            "-i", str(src), "-c:v", "libx264", "-c:a", "aac", "-b:a", "48k", str(mp4)],
                           check=True, timeout=20)

        def reject(shot):
            try:
                verify_narration(ffmpeg, mp4, speech)
            except RuntimeError as exc:
                assert f"shot {shot}" in str(exc), exc
            else:
                raise AssertionError("MP4 with missing speech passed verification")

        encode(ref)
        verify_narration(ffmpeg, mp4, speech)
        for named in ("lead-in", "impact", "breath"):
            edited = root / f"{named}.wav"
            edited_cues, edited_speech = mix_track(ffmpeg, edited, 8, [0, 4, 8], "cinematic", track, [named], 24)
            assert edited_cues == cues
            encode(edited)
            verify_narration(ffmpeg, mp4, edited_speech)
        altered = root / "altered.wav"
        wav(altered, music(8, "cinematic", [4]))
        encode(altered)
        reject(1)
        with wave.open(str(ref), "rb") as combined:
            samples = np.frombuffer(combined.readframes(combined.getnframes()), dtype="<i2").astype(float) / 32768
        clipped = samples.copy()
        clipped[RATE // 2:RATE] = 0
        wav(altered, clipped)
        encode(altered)
        reject(1)
        samples[4 * RATE:] = 0
        wav(altered, samples)
        encode(altered)
        reject(2)
        wav(altered, np.zeros(8 * RATE))
        encode(altered)
        reject(1)
        print("PASS decoded AAC retains both lines; music-only, silent AAC, lost speech mid-line and a muted final shot all fail")


if __name__ == "__main__":
    main()
