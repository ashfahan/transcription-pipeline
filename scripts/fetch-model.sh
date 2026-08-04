#!/usr/bin/env bash
# Download a ggml whisper model. Default is base.en (~148 MB), which is a fair
# accuracy/speed trade-off on CPU. tiny.en is ~78 MB and roughly 3x faster;
# small.en is ~488 MB and noticeably better on accented speech.
set -euo pipefail

MODEL="${1:-base.en}"
DEST_DIR="${MODEL_DIR:-./models}"
DEST="${DEST_DIR}/ggml-${MODEL}.bin"
URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${MODEL}.bin"

mkdir -p "$DEST_DIR"

if [ -f "$DEST" ]; then
  echo "Model already present: $DEST"
  exit 0
fi

echo "Downloading ${MODEL} -> ${DEST}"
curl -L --fail --progress-bar -o "${DEST}.part" "$URL"
mv "${DEST}.part" "$DEST"
echo "Done: $DEST"
