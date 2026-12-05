"""Download the pinned offline Russian voice at build time, never per request."""
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
import sys

REVISION = "a6a610ca99eea18a5730d7db5b46ad129b80d5ac"
ORIGIN = f"https://huggingface.co/rhasspy/piper-voices/resolve/{REVISION}/ru/ru_RU/dmitri/medium/"
FILES = {
    ".onnx": (70_000_000, "9ed9941bac7373f2ec1be36627e0e71a349a59ca5522d4363fd50701db05193a"),
    ".onnx.json": (32_000, "c3741c9c1558fc38e902fd80d39155c32a7d019d7d17e3a43eac66b7bd3fbe09"),
}


def get(root, suffix, maximum, checksum):
    target = root / f"ru-RU-male{suffix}"
    if target.is_file() and target.stat().st_size <= maximum and sha256(target.read_bytes()).hexdigest() == checksum:
        return
    with NamedTemporaryFile(dir=root, delete=False) as temporary:
        path = Path(temporary.name)
    try:
        digest = sha256()
        received = 0
        with urlopen(ORIGIN + "ru_RU-dmitri-medium" + suffix, timeout=25) as response, path.open("wb") as output:
            while chunk := response.read(256 * 1024):
                received += len(chunk)
                if received > maximum:
                    raise ValueError("Bundled voice download exceeds expected size")
                digest.update(chunk)
                output.write(chunk)
        if digest.hexdigest() != checksum:
            raise ValueError("Bundled voice checksum mismatch")
        path.replace(target)
    finally:
        path.unlink(missing_ok=True)


def main():
    root = Path(sys.argv[1])
    root.mkdir(parents=True, exist_ok=True)
    for suffix, (maximum, checksum) in FILES.items():
        get(root, suffix, maximum, checksum)
    from piper_tts import PiperVoice
    voice = PiperVoice.load(root / "ru-RU-male.onnx", use_cuda=False)
    if not any(chunk.audio_int16_bytes for chunk in voice.synthesize("Голос готов.")):
        raise RuntimeError("Bundled Russian voice returned no samples")
    (root / "ready").write_text("piper-ru-v1\n", encoding="ascii")


if __name__ == "__main__":
    main()
