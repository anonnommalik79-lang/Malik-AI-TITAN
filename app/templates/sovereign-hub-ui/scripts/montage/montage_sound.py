"""Malik Montage sound: original score, beat grid, SFX, voice, ducking and loudness."""
import json
import math
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

RATE = 48000
TAU = math.tau
MOODS = {
    #           bpm  root   progression (semitones from root)      drums
    "energetic": (124, 55.0, (0, 8, 3, 10), "four"),
    "cinematic": (92, 49.0, (0, 8, 5, 10), "half"),
    "calm": (78, 58.27, (0, 5, 9, 7), "soft"),
    "epic": (100, 43.65, (0, 8, 3, 10), "epic"),
    "tech": (112, 61.74, (0, 3, 10, 7), "four"),
    "warm": (86, 51.91, (0, 9, 5, 7), "soft"),
}


def _env(n, attack, decay):
    t = np.arange(n) / RATE
    return np.minimum(1, t / max(attack, 1e-4)) * np.exp(-t / max(decay, 1e-4))


def _noise(n, seed):
    return np.random.default_rng(seed).standard_normal(n)


def _lowpass(x, alpha):
    # One-pole low-pass via cumulative filtering in blocks (vectorised IIR approximation).
    out = np.empty_like(x)
    acc = 0.
    step = 4096
    for i in range(0, len(x), step):
        block = x[i:i + step]
        k = np.arange(1, len(block) + 1)
        decay = (1 - alpha) ** k
        conv = np.convolve(block, alpha * (1 - alpha) ** np.arange(min(len(block), 2048)))[:len(block)]
        out[i:i + step] = conv + acc * decay
        acc = out[i + len(block) - 1]
    return out


def score(duration, mood="cinematic", seed=1):
    """Original procedural music that lands exactly on `duration`."""
    bpm, root, prog, drums = MOODS.get(mood, MOODS["cinematic"])
    n = int(round(duration * RATE))
    t = np.arange(n) / RATE
    beat = 60 / bpm
    bar = beat * 4
    pcm = np.zeros(n)
    rng = np.random.default_rng(seed)
    voicing = (0, 7, 12, 15) if mood in ("cinematic", "epic", "tech") else (0, 4, 7, 11)
    # Pads: detuned harmonic stacks, one chord per bar, slow swells.
    for b in range(int(duration / bar) + 2):
        start = b * bar
        i0, i1 = int(start * RATE), min(n, int((start + bar * 1.1) * RATE))
        if i0 >= n:
            break
        seg_t = t[i0:i1] - start
        env = np.sin(np.pi * np.clip(seg_t / (bar * 1.1), 0, 1)) ** 1.5
        semis = prog[b % len(prog)]
        for v in voicing:
            f = root * 2 ** ((semis + v + 12) / 12)
            for det in (-.11, .13):
                pcm[i0:i1] += .022 * env * (np.sin(TAU * f * (1 + det / 100) * seg_t) + .3 * np.sin(TAU * 2 * f * seg_t))
        # Bass on the beat.
        bf = root * 2 ** (semis / 12)
        for k in range(4):
            j0 = int((start + k * beat) * RATE)
            if j0 >= n:
                break
            m = min(n - j0, int(beat * RATE * .9))
            pcm[j0:j0 + m] += .085 * _env(m, .005, beat * .5) * np.sin(TAU * bf * np.arange(m) / RATE)
    # Drums.
    kick_len = int(.3 * RATE)
    kt = np.arange(kick_len) / RATE
    kick = np.sin(TAU * (50 * kt + 90 * (1 - np.exp(-kt * 28)) / 28)) * np.exp(-kt * 9)
    snare = _noise(int(.2 * RATE), seed) * _env(int(.2 * RATE), .001, .06) * .5
    hat = np.diff(_noise(int(.06 * RATE) + 1, seed + 1)) * _env(int(.06 * RATE), .0005, .012) * .25
    total_beats = int(duration / beat) + 1
    for k in range(total_beats):
        at = int(k * beat * RATE)
        if at >= n:
            break
        def put(sample, gain, offset=0):
            j = at + offset
            if j < n:
                m = min(len(sample), n - j)
                pcm[j:j + m] += sample[:m] * gain
        if drums == "four":
            put(kick, .55)
            if k % 2 == 1:
                put(snare, .35)
            put(hat, .5, int(beat * RATE / 2))
        elif drums == "half":
            if k % 4 == 0:
                put(kick, .6)
            if k % 4 == 2:
                put(snare, .3)
            put(hat, .25, int(beat * RATE / 2))
        elif drums == "epic":
            if k % 2 == 0:
                put(kick, .7)
            if k % 4 == 3:
                put(snare * 1.3, .4)
        else:
            if k % 4 == 0:
                put(kick, .3)
            put(hat, .12, int(beat * RATE / 2))
    # Arp sparkle for energy moods.
    if mood in ("energetic", "tech", "epic"):
        step = beat / 2
        for k in range(int(duration / step)):
            at = int(k * step * RATE)
            semis = prog[int(k * step / bar) % len(prog)] + (0, 7, 12, 7)[k % 4]
            f = root * 4 * 2 ** (semis / 12)
            m = min(n - at, int(step * RATE))
            pcm[at:at + m] += .03 * _env(m, .002, step * .4) * np.sign(np.sin(TAU * f * np.arange(m) / RATE)) * .6
    # Exact ending: final hit and a short tail that stops on the last sample.
    tail = min(n, int(1.2 * RATE))
    pcm[-tail:] *= np.linspace(1, 0, tail) ** 1.4
    fade_in = min(n, int(.08 * RATE))
    pcm[:fade_in] *= np.linspace(0, 1, fade_in)
    return pcm / max(1e-6, np.max(np.abs(pcm))) * .6


def detect_beats(pcm):
    """Onset-strength beat tracking: spectral flux, tempo by autocorrelation, phase by alignment."""
    hop, win = 512, 1024
    frames = max(1, (len(pcm) - win) // hop)
    if frames < 8:
        return np.array([])
    idx = np.arange(win)[None, :] + hop * np.arange(frames)[:, None]
    spec = np.abs(np.fft.rfft(pcm[idx] * np.hanning(win), axis=1))
    flux = np.maximum(0, np.diff(np.log1p(spec), axis=0)).sum(1)
    flux = (flux - flux.mean()) / (flux.std() + 1e-9)
    fps = RATE / hop
    ac = np.correlate(flux, flux, "full")[len(flux) - 1:]
    lo, hi = int(fps * 60 / 180), int(fps * 60 / 60)
    if hi >= len(ac):
        return np.array([])
    period = lo + int(np.argmax(ac[lo:hi]))
    phases = [flux[p::period].sum() for p in range(period)]
    phase = int(np.argmax(phases))
    return (phase + np.arange(0, len(flux) - phase, period)) / fps + hop / RATE


def snap_cuts(durations, beats, total, window=.3):
    """Move cut points onto beats (within `window` s) while keeping each shot >= 1.2 s."""
    if len(beats) == 0 or len(durations) < 2:
        return durations
    cuts = np.cumsum(durations)[:-1]
    snapped = []
    prev = 0.
    for cut in cuts:
        near = beats[np.argmin(np.abs(beats - cut))]
        c = near if abs(near - cut) <= window and near - prev >= 1.2 else cut
        snapped.append(c)
        prev = c
    edges = [0., *snapped, total]
    out = [edges[i + 1] - edges[i] for i in range(len(durations))]
    return out if min(out) >= 1.0 else durations


def whoosh(seconds=.45, seed=7):
    n = int(seconds * RATE)
    x = _noise(n, seed)
    env = np.sin(np.pi * np.linspace(0, 1, n)) ** 2
    bright = _lowpass(x, .05) * (1 - np.linspace(0, 1, n)) + _lowpass(x, .25) * np.linspace(0, 1, n)
    return bright * env * .9


def impact(seed=8):
    n = int(.7 * RATE)
    t = np.arange(n) / RATE
    boom = np.sin(TAU * (42 * t + 60 * (1 - np.exp(-t * 20)) / 20)) * np.exp(-t * 6)
    click = _noise(n, seed) * np.exp(-t * 60) * .3
    return (boom + click) * .9


def riser(seconds=1.2, seed=9):
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    up = np.linspace(0, 1, n)
    tone = np.sin(TAU * (200 * t + 600 * t * t / (2 * seconds))) * up ** 2 * .25
    air = _lowpass(_noise(n, seed), .02 + .2 * .5) * up ** 2.5 * .8
    return tone + air


SFX = {"whoosh": whoosh, "impact": impact, "riser": riser}


def load_wav(path, ffmpeg=None):
    path = Path(path)
    if path.suffix.lower() != ".wav":
        # Compressed narration (e.g. MP3 from ElevenLabs): decode with FFmpeg.
        import imageio_ffmpeg
        out = subprocess.run([ffmpeg or imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-nostdin", "-i", str(path), "-ac", "1",
                              "-ar", str(RATE), "-f", "s16le", "pipe:1"], capture_output=True, timeout=60)
        if out.returncode or len(out.stdout) < RATE // 10:
            raise ValueError("Undecodable voice audio")
        data = np.frombuffer(out.stdout, "<i2").astype(np.float64) / 32768
        return _trim(data)
    with wave.open(str(path), "rb") as w:
        ch, width, rate, frames = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        if width != 2 or not 8000 <= rate <= 48000 or frames > rate * 120:
            raise ValueError("Unsupported voice WAV")
        data = np.frombuffer(w.readframes(frames), "<i2").astype(np.float64) / 32768
    if ch > 1:
        data = data.reshape(-1, ch).mean(1)
    if rate != RATE:
        data = np.interp(np.arange(int(len(data) * RATE / rate)) * rate / RATE, np.arange(len(data)), data)
    return _trim(data)


def _trim(data):
    active = np.flatnonzero(np.abs(data) > .01)
    if active.size < RATE * .05:
        raise ValueError("Silent voice")
    head = max(0, active[0] - int(.02 * RATE))
    return data[head:active[-1] + int(.04 * RATE)]


def estimate_words(samples, text, offset):
    """Word timings from the voiced envelope when the TTS gives none."""
    words = re.findall(r"\S+", text)
    if not words:
        return []
    frame = int(.02 * RATE)
    env = np.sqrt(np.convolve(samples ** 2, np.ones(frame) / frame, "same"))
    voiced = env > max(.012, env.max() * .08)
    weights = np.array([max(2, len(re.sub(r"\W", "", w))) + (3 if re.search(r"[.,!?;:…]$", w) else 0) for w in words], float)
    # Map cumulative character weight onto cumulative voiced time.
    vt = np.cumsum(voiced) / max(1, voiced.sum())
    cw = np.concatenate([[0], np.cumsum(weights) / weights.sum()])
    times = np.interp(cw, vt, np.arange(len(samples)) / RATE)
    return [(offset + times[i], offset + times[i + 1], w) for i, w in enumerate(words)]


def clip_audio(ffmpeg, path, start, length, speed=1., denoise=True):
    chain = []
    if denoise:
        chain.append("afftdn=nf=-25")
    s = speed
    while s > 2:
        chain.append("atempo=2.0")
        s /= 2
    while s < .5:
        chain.append("atempo=0.5")
        s /= .5
    if abs(s - 1) > 1e-3:
        chain.append(f"atempo={s:.4f}")
    cmd = [ffmpeg, "-v", "error", "-nostdin", "-ss", f"{start:.3f}", "-t", f"{length * speed:.3f}", "-i", str(path), "-vn",
           "-ac", "1", "-ar", str(RATE)] + (["-af", ",".join(chain)] if chain else []) + ["-f", "s16le", "pipe:1"]
    out = subprocess.run(cmd, capture_output=True, timeout=90)
    if out.returncode or not out.stdout:
        return None
    x = np.frombuffer(out.stdout, "<i2").astype(np.float64) / 32768
    rms = np.sqrt(np.mean(x ** 2)) if len(x) else 0
    if rms < 1e-4:
        return None
    return x * min(.12 / rms, .9 / max(1e-6, np.abs(x).max()))


def mix(total, music=None, voices=(), clips=(), sfx=()):
    """music: array; voices: [(start, samples)]; clips: [(start, samples, gain)]; sfx: [(start, samples, gain)]."""
    n = int(round(total * RATE))
    out = np.zeros(n)
    duck = np.ones(n)
    for start, samples in voices:
        i = int(start * RATE)
        m = min(len(samples), n - i)
        if m <= 0:
            continue
        out[i:i + m] += samples[:m] * min(.16 / max(1e-6, np.sqrt(np.mean(samples ** 2))), .9 / np.abs(samples).max())
        a, b = max(0, i - int(.12 * RATE)), min(n, i + m + int(.25 * RATE))
        duck[a:b] = np.minimum(duck[a:b], .22)
    for start, samples, gain in clips:
        i = int(start * RATE)
        m = min(len(samples), n - i)
        if m > 0:
            out[i:i + m] += samples[:m] * gain
            duck[i:i + m] = np.minimum(duck[i:i + m], .45)
    if music is not None:
        k = int(.15 * RATE)
        smooth = np.convolve(duck, np.ones(k) / k, "same")
        m = min(n, len(music))
        out[:m] += music[:m] * smooth[:m] * .55
    for start, samples, gain in sfx:
        i = max(0, int(start * RATE))
        m = min(len(samples), n - i)
        if m > 0:
            out[i:i + m] += samples[:m] * gain
    peak = np.abs(out).max()
    if peak > .95:
        out *= .95 / peak
    return out


def write_wav(path, pcm):
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        w.writeframes((np.clip(pcm, -1, 1) * 32767).astype("<i2").tobytes())


PRE = "acompressor=threshold=-20dB:ratio=3:attack=8:release=120:makeup=2,alimiter=limit=0.8:level=false"


def loudnorm(ffmpeg, src, dst, target=-14., peak=-1.):
    """Bus compression + two-pass EBU R128 normalisation, then a measured trim
    so the delivered file lands within ~0.5 LU of the target at <= -1 dBTP."""
    first = subprocess.run([ffmpeg, "-v", "info", "-nostdin", "-i", str(src), "-af",
                            f"{PRE},loudnorm=I={target}:TP={peak}:LRA=11:print_format=json", "-f", "null", "-"],
                           capture_output=True, text=True, timeout=120)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", first.stderr)
    if not m:
        raise RuntimeError("Loudness measurement failed")
    s = json.loads(m.group(0))
    af = (f"{PRE},loudnorm=I={target}:TP={peak}:LRA=11:measured_I={s['input_i']}:measured_TP={s['input_tp']}:"
          f"measured_LRA={s['input_lra']}:measured_thresh={s['input_thresh']}:offset={s['target_offset']}")
    stage = Path(dst).with_suffix(".stage.wav")
    subprocess.run([ffmpeg, "-v", "error", "-nostdin", "-y", "-i", str(src), "-af", af, "-ar", str(RATE), "-ac", "2",
                    str(stage)], check=True, capture_output=True, timeout=120)
    level, _ = measure_loudness(ffmpeg, stage)
    trim = 0. if level is None else max(-6., min(6., target - level))
    subprocess.run([ffmpeg, "-v", "error", "-nostdin", "-y", "-i", str(stage), "-af",
                    f"volume={trim:.2f}dB,alimiter=limit={10 ** ((peak - 2.0) / 20):.4f}:level=false", "-ar", str(RATE), "-ac", "2",
                    str(dst)], check=True, capture_output=True, timeout=120)
    stage.unlink(missing_ok=True)


def measure_loudness(ffmpeg, path):
    out = subprocess.run([ffmpeg, "-v", "info", "-nostdin", "-i", str(path), "-map", "0:a:0", "-af",
                          "loudnorm=print_format=json", "-f", "null", "-"], capture_output=True, text=True, timeout=120)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", out.stderr)
    if not m:
        return None, None
    s = json.loads(m.group(0))
    return float(s["input_i"]), float(s["input_tp"])


def silences(ffmpeg, path, noise=-32, minimum=.45):
    out = subprocess.run([ffmpeg, "-v", "info", "-nostdin", "-i", str(path), "-vn", "-af",
                          f"silencedetect=noise={noise}dB:d={minimum}", "-f", "null", "-"], capture_output=True, text=True, timeout=120)
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", out.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", out.stderr)]
    return [(s, e) for s, e in zip(starts, ends + [None] * (len(starts) - len(ends))) if e is not None]
