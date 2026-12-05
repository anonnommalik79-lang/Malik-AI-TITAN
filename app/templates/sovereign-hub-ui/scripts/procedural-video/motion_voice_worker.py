"""Synthesize Motion sentences with one installed CPU neural voice per job."""
import json
import os
import re
import sys
import wave
from importlib.util import find_spec
from pathlib import Path


def word_boundaries(alignments, text, rate, frames):
    tokens = re.findall(r"[^\W_]+(?:[’'-][^\W_]+)*", text)
    intervals = []
    position = 0
    start = None
    for item in alignments or []:
        if item.phoneme.isspace() or item.phoneme in "^$.,!?;:—":
            if start is not None and position > start:
                intervals.append((start, position))
            start = None
        elif start is None:
            start = position
        position += int(item.num_samples)
    if start is not None and position > start:
        intervals.append((start, position))
    if len(tokens) != len(intervals) or abs(position - frames) > 128:
        return []
    return [(start / rate, end / rate, word) for word, (start, end) in zip(tokens, intervals)]


def piper_synthesizer(model_path, pace, align):
    from piper_tts import PiperVoice, SynthesisConfig

    align = bool(align and find_spec("onnx"))
    voice = PiperVoice.load(model_path, use_cuda=False, include_alignments=align)
    config = SynthesisConfig(length_scale=1 / pace)

    def synthesize(text, filename):
        with wave.open(filename, "wb") as wav:
            boundaries = voice.synthesize_wav(text, wav, syn_config=config, include_alignments=align)
            return word_boundaries(boundaries, text, wav.getframerate(), wav.getnframes()) if align else []

    return synthesize


def kazakh_synthesizer(model_path, pace, _align):
    os.environ["HF_HUB_OFFLINE"] = "1"
    import numpy as np
    import torch
    from kokoro import KModel
    from misaki.espeak import EspeakG2P

    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    root = Path(model_path)
    g2p = EspeakG2P(language="kk")
    model = KModel(
        repo_id="hexgrad/Kokoro-82M",
        config=str(root / "config.json"),
        model=str(root / "kokoro_kazakh.pth"),
    ).cpu().eval()
    voicepack = torch.load(root / "km_m1.pt", map_location="cpu", weights_only=True)

    def synthesize(text, filename):
        phonemes, _ = g2p(text)
        if not 1 <= len(phonemes) <= 500:
            raise ValueError("Kazakh speech sentence is outside the model context")
        style = voicepack[min(len(phonemes) - 1, voicepack.shape[0] - 1)]
        with torch.inference_mode():
            audio = model(phonemes, style, speed=pace).cpu().numpy()
        with wave.open(filename, "wb") as wav:
            wav.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
            wav.writeframes((np.clip(audio, -.999, .999) * 32767).astype("<i2").tobytes())

    return synthesize


def main():
    request = json.loads(sys.stdin.buffer.read(8192).decode("utf-8"))
    path = Path(request["model"])
    pace = float(request["pace"])
    segments = request["segments"]
    if not path.is_absolute() or not .85 <= pace <= 1.2 or not 1 <= len(segments) <= 8:
        raise ValueError("Invalid speech job")
    factory = {"piper": piper_synthesizer, "kokoro-kk": kazakh_synthesizer}[request["provider"]]
    speak = factory(str(path), pace, request.get("align") is True)
    for segment in segments:
        filename = segment["file"]
        text = segment["text"]
        if not re.fullmatch(r"voice-[0-7]\.wav", filename) or not 1 <= len(text) <= 200:
            raise ValueError("Invalid speech segment")
        temporary = filename + ".tmp"
        words = speak(text, temporary)
        os.replace(temporary, filename)
        boundaries = Path(filename).with_suffix(".words.json")
        if words:
            boundaries.write_text(json.dumps(words, ensure_ascii=False), encoding="utf-8")
        else:
            boundaries.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
