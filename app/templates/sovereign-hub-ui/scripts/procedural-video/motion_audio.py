"""Original score, measured sentence cues, voice mix and subtitle export."""
import math
import json
import subprocess
import wave
from pathlib import Path

import numpy as np

RATE = 24000
TAU = math.tau
STYLES = {"ambient": 55, "pulse": 65.41, "bright": 130.81, "cinematic": 55}
CUT_SOUNDS = ("lead-in", "impact", "breath")
CAPTION_STYLES = {
    "minimal": (4.3, "&H00FFFFFF", 0, 2.5, 1.0),
    "cinematic": (4.8, "&H00EDF5FF", 0, 2.5, 1.0),
    "shorts": (5.1, "&H00E1F6FF", -1, 3.0, 2.0),
    "karaoke": (5.2, "&H00CDEFFF", -1, 3.0, 2.0),
}


def music(seconds, style, cuts, cut_sounds=(), fps=None):
    t = np.arange(round(RATE * seconds)) / RATE
    root = STYLES.get(style)
    if not root:
        return np.zeros_like(t)
    fade = np.clip(np.minimum(t / .2, (seconds - t) / .35), 0, 1)
    pcm = .09 * np.sin(TAU * root * t) + .035 * np.sin(TAU * root * 1.5 * t)
    beat = t % (.75 if style == "ambient" else .5)
    pcm += .11 * np.exp(-beat * 18) * np.sin(TAU * (54 * beat + 4 * np.sqrt(beat)))
    for index, cut in enumerate(cuts):
        if index < len(cut_sounds) and cut_sounds[index] is not None:
            continue
        hit = np.maximum(t - cut, 0)
        pcm += .08 * (t >= cut) * np.exp(-hit * 6) * np.sin(TAU * root * 3 * hit)
    if style == "cinematic":
        notes = [110, 130.81, 146.83, 164.81, 146.83, 130.81]
        for idx, (start, stop) in enumerate(zip([0, *cuts], [*cuts, seconds])):
            phase = np.clip((t - start) / (stop - start), 0, 1)
            envelope = np.sin(np.pi * phase) ** 2
            frequency = notes[idx % len(notes)]
            pcm += envelope * (.055 * np.sin(TAU * frequency * t) + .025 * np.sin(TAU * frequency * 1.5 * t))
    # Apply accents to the score only, before narration is mixed and ducked.
    # Use local slices and constrain each envelope to adjacent shots.
    for index, (left, cut, right) in enumerate(zip([0, *cuts], cuts, [*cuts, seconds][1:])):
        sound = cut_sounds[index] if index < len(cut_sounds) else None
        if sound is None:
            continue
        # A hard cut starts on the first frame at or beyond its planned time.
        edge = math.ceil(cut * fps - 1e-8) / fps if fps else cut
        lead = min(.48, (edge - left) * .36)
        tail = min(.78, (right - edge) * .39)
        if min(lead, tail) <= 1 / RATE:
            continue
        start, stop = max(0, round((edge - lead) * RATE)), min(len(pcm), round((edge + tail) * RATE))
        offset = t[start:stop] - edge
        pre = offset < 0
        approach = np.clip((offset + lead) / lead, 0, 1)
        release = np.clip(offset / tail, 0, 1)
        if sound == "lead-in":
            # A low rising tonal cue, tapered to zero at the cut.
            envelope = np.sin(np.pi * approach) ** 2 * approach
            pcm[start:stop] += pre * .16 * envelope * np.sin(TAU * (78 * (offset + lead) + 23 * (offset + lead) ** 2))
        elif sound == "impact":
            age = np.maximum(offset, 0)
            envelope = np.minimum(1, age / .012) * np.exp(-age * 8) * (1 - release) ** 2
            pcm[start:stop] += (~pre) * .17 * envelope * np.sin(TAU * (47 * age + 2.2 * (1 - np.exp(-age * 9))))
        elif sound == "breath":
            # Smooth attenuation, not a digital click; leave speech intact.
            depth = np.where(pre, approach ** 2, (1 - release) ** 2)
            pcm[start:stop] *= 1 - .96 * depth
    return pcm * fade


def load_voice(path):
    with wave.open(str(path), "rb") as wav:
        rate = wav.getframerate()
        frames = wav.getnframes()
        if wav.getsampwidth() != 2 or wav.getnchannels() != 1 or not 8000 <= rate <= 48000 or not 0 < frames <= rate * 34:
            raise ValueError("Invalid speech PCM format")
        samples = np.frombuffer(wav.readframes(frames), dtype="<i2").astype(np.float64) / 32768
    active = np.flatnonzero(np.abs(samples) >= .012)
    if active.size < rate * .035:
        raise ValueError("Speech is silent")
    head = max(0, active[0] - round(rate * .018))
    samples = samples[head:active[-1] + 1 + round(rate * .025)]
    if rate != RATE:
        samples = np.interp(np.arange(math.floor(len(samples) * RATE / rate)) * rate / RATE,
                            np.arange(len(samples)), samples)
    return samples, head / rate


def fit_voice(ffmpeg, samples, available):
    if len(samples) <= available:
        return samples
    tempo = len(samples) / available * 1.035
    if tempo > 1.38:
        return None
    accelerated = subprocess.run(
        [ffmpeg, "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0",
         "-af", f"atempo={tempo:.5f}", "-threads", "1", "-f", "s16le", "pipe:1"],
        input=(samples * 32767).astype("<i2").tobytes(), capture_output=True, check=True, timeout=12,
    )
    result = np.frombuffer(accelerated.stdout, dtype="<i2").astype(np.float64) / 32768
    return result if 0 < len(result) <= available else None


def mix_track(ffmpeg, target, duration, times, score, narration, cut_sounds=(), fps=None):
    """Return only measured PCM cue intervals, in seconds relative to the video."""
    pcm = music(duration, score, times[1:-1], cut_sounds, fps)
    cues = []
    speech = []
    for segment in (narration or {}).get("segments", []):
        scene = segment["scene"]
        file = segment["file"]
        text = segment["text"]
        if not isinstance(scene, int) or not 0 <= scene < len(times) - 1 or file != f"voice-{scene}.wav" or not 1 <= len(text) <= 200:
            raise ValueError("Invalid narration segment")
        scene_start, scene_end = times[scene:scene + 2]
        padding = min(.16, (scene_end - scene_start) * .08)
        first = round((scene_start + padding) * RATE)
        limit = round((scene_end - padding) * RATE)
        voice_path = target.parent / file
        try:
            original, trimmed = load_voice(voice_path)
        except (OSError, EOFError, wave.Error, ValueError) as exc:
            raise ValueError(f"MOTION_VOICE: shot {scene + 1}: narration PCM is missing or silent") from exc
        samples = fit_voice(ffmpeg, original, limit - first)
        if samples is None:
            raise ValueError(f"MOTION_VOICE: shot {scene + 1}: narration is longer than the shot; write a shorter complete sentence")
        rms = np.sqrt(np.mean(samples ** 2))
        samples *= min(.13 / max(rms, 1e-6), .89 / np.max(np.abs(samples)), 6.0)
        end = first + len(samples)
        blend_in, blend_out = max(0, first - round(.08 * RATE)), min(len(pcm), end + round(.18 * RATE))
        pcm[blend_in:first] *= np.linspace(1, .16, first - blend_in)
        pcm[first:end] *= .16
        pcm[end:blend_out] *= np.linspace(.16, 1, blend_out - end)
        pcm[first:end] += samples
        speech.append((scene, first, samples))
        start_time, end_time = first / RATE, end / RATE
        words = []
        boundaries = voice_path.with_suffix(".words.json")
        if samples is original and narration["captions"] == "karaoke" and narration["provider"] == "piper" and boundaries.is_file():
            for word_start, word_end, word in json.loads(boundaries.read_text(encoding="utf-8")):
                begin = max(start_time, start_time + word_start - trimmed)
                stop = min(end_time, start_time + word_end - trimmed)
                if begin < stop:
                    words.append((begin, stop, word))
        cues.extend(words or [(start_time, end_time, text)])
    peak = np.max(np.abs(pcm))
    if peak > .94:
        pcm *= .94 / peak
    with wave.open(str(target), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes((pcm * 32767).astype("<i2").tobytes())
    return cues, speech


def verify_narration(ffmpeg, path, speech):
    """Match each synthesized line to decoded AAC, not just the presence of audio."""
    if not speech:
        return
    pcm = subprocess.run(
        [ffmpeg, "-v", "error", "-xerror", "-threads", "1", "-i", str(path),
         "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "pipe:1"],
        capture_output=True, check=True, timeout=15,
    ).stdout
    decoded = np.frombuffer(pcm, dtype="<i2").astype(np.float64) / 32768
    # Filter out the score's low bass and remove any DC. AAC can change
    # peaks, so evaluate band energy and similarity on the whole sentence.
    for scene, first, reference in speech:
        actual = decoded[first:first + len(reference)]
        if len(actual) == len(reference):
            a, b = np.diff(actual), np.diff(reference)
            energy = float(np.linalg.norm(b))
            received = float(np.linalg.norm(a))
            if energy > 0 and received >= .35 * energy and float(a @ b) >= .60 * received * energy:
                chunk = RATE // 4
                # Check strong quarter-second windows too: a largely intact
                # sentence must not hide a dropped word-sized stretch.
                threshold = .20 * energy / math.sqrt(max(1, len(b) / chunk))
                lost = False
                for offset in range(0, len(b) - chunk + 1, chunk):
                    ac, bc = a[offset:offset + chunk], b[offset:offset + chunk]
                    expected = float(np.linalg.norm(bc))
                    if expected <= threshold:
                        continue
                    heard = float(np.linalg.norm(ac))
                    if heard < .25 * expected or float(ac @ bc) < .33 * expected * heard:
                        lost = True
                        break
                if not lost:
                    continue
        raise RuntimeError(f"MOTION_NARRATION_LOST: shot {scene + 1}")


def timestamp(seconds, divider=","):
    total_ms = round(seconds * 1000)
    total_seconds, millis = divmod(total_ms, 1000)
    minutes, second = divmod(total_seconds, 60)
    hour, minute = divmod(minutes, 60)
    return f"{hour:02d}:{minute:02d}:{second:02d}{divider}{millis:03d}"


def ass_timestamp(seconds):
    whole, centisecond = divmod(round(seconds * 100), 100)
    minutes, second = divmod(whole, 60)
    hour, minute = divmod(minutes, 60)
    return f"{hour}:{minute:02d}:{second:02d}.{centisecond:02d}"


def clean_caption(text):
    return " ".join(text.replace("\r", " ").replace("\n", " ").split())


def write_captions(directory, cues, width, height, style, font):
    font_scale, color, bold, outline, shadow = CAPTION_STYLES[style]
    size = round(min(width, height) * font_scale / 100)
    vertical = height > width
    margin = round(width * (.10 if vertical else .08))
    bottom = round(height * (.16 if vertical else .09))
    ass = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {width}", f"PlayResY: {height}",
        "WrapStyle: 0", "ScaledBorderAndShadow: yes", "", "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Motion,{font},{size},{color},&H000000FF,&H10202020,&H80202020,{bold},0,0,0,100,100,0,0,1,{outline},{shadow},2,{margin},{margin},{bottom},1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    srt = []
    vtt = ["WEBVTT", ""]
    for index, (start, end, text) in enumerate(cues, 1):
        line = clean_caption(text)
        plain = line.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        srt.extend([str(index), f"{timestamp(start)} --> {timestamp(end)}", plain, ""])
        vtt.extend([f"{timestamp(start, '.')} --> {timestamp(end, '.')}", plain, ""])
        # Literal braces and backslashes must not become libass override tags.
        literal = line.translate(str.maketrans({"{": "｛", "}": "｝", "\\": "＼"}))
        cue_ms = round((end - start) * 1000)
        if style == "karaoke" and " " not in line:
            fade_in, fade_out = min(35, cue_ms // 4), min(25, cue_ms // 5)
        elif style in ("cinematic", "shorts"):
            fade_in, fade_out = min(120, cue_ms // 6), min(90, cue_ms // 8)
        else:
            fade_in = fade_out = 0
        fade = rf"{{\fad({fade_in},{fade_out})}}" if fade_in or fade_out else ""
        ass.append(f"Dialogue: 0,{ass_timestamp(start)},{ass_timestamp(end)},Motion,,0,0,0,,{fade}{literal}")
    for suffix, rows in (("srt", srt), ("vtt", vtt), ("ass", ass)):
        (Path(directory) / f"motion.{suffix}").write_text("\n".join(rows) + "\n", encoding="utf-8")
