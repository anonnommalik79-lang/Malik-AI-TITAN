#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Optional installation: a failed renderer must not take down the chat service.
if ! command -v python3 >/dev/null; then echo "Skia renderer unavailable: Python missing"; exit 0; fi
if ! python3 -m venv .video-venv; then echo "Skia renderer unavailable: venv failed"; exit 0; fi
if ! .video-venv/bin/python -m pip install --disable-pip-version-check --timeout 20 --retries 1 --only-binary=:all: -r video-engine/requirements.txt; then
  echo "Skia renderer dependencies unavailable"; exit 0
fi
if ! .video-venv/bin/python video-engine/render.py --check; then echo "Skia renderer self-test failed"; exit 0; fi
echo "Malik Video Engine: Skia dependencies and MP4 smoke test OK"
