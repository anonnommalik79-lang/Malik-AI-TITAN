"""Regression for the decoded MP4 speech gate, without a provider or model."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import wave

import imageio_ffmpeg
import numpy as np
from motion_audio import RATE, mix_track, music, verify_narration


def wav(path, samples):
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        out.writeframes((samples * 32767).astype("<i2").tobytes())


def main():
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
