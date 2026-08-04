#!/usr/bin/env bash
# Builds the test audio locally, so the repo carries no binary blobs it did not
# make itself and there is no licensing question about the recordings.
#
# Two groups: normal files for the happy path, and awkward ones under edge/
# for the cases that are easy to get wrong.
set -euo pipefail

OUT="${1:-samples}"
EDGE="$OUT/edge"
mkdir -p "$OUT" "$EDGE"

Q=(-hide_banner -loglevel error -y)

SHORT_TEXT="This is a short test clip for the transcription pipeline. It runs about ten seconds and stays inside a single chunk."

LONG_TEXT="This is a longer test clip for the transcription pipeline. \
It is deliberately long enough to be split into several chunks. \
The chunker looks for silences and cuts there, so that no word is broken in half. \
Each chunk is transcribed on its own worker, and the timestamps are shifted back \
into the timeline of the original file before the segments are stitched together. \
Where there was no silence to cut on, the chunks overlap slightly, and the duplicate \
segments in the overlap are removed during stitching. \
That is the part that usually goes wrong, so it is worth testing with a file like this one."

say_to_wav() {
  local text="$1" dest="$2"
  if command -v say >/dev/null 2>&1; then
    say -o "$dest" --data-format=LEI16@16000 "$text"
  elif command -v espeak-ng >/dev/null 2>&1; then
    espeak-ng -w "$dest" "$text"
  elif command -v espeak >/dev/null 2>&1; then
    espeak -w "$dest" "$text"
  else
    echo "Need 'say' (macOS) or 'espeak' to synthesize speech." >&2
    exit 1
  fi
}

echo "Normal files:"

# One chunk, and the same audio in other containers so the conversion step
# gets exercised rather than assumed.
say_to_wav "$SHORT_TEXT" "$OUT/short.wav"
ffmpeg "${Q[@]}" -i "$OUT/short.wav" -ar 44100 -ac 2 -b:a 128k "$OUT/short.mp3"
ffmpeg "${Q[@]}" -i "$OUT/short.wav" -ar 48000 -ac 2 -c:a aac "$OUT/short.m4a"

# Several chunks, with real pauses to cut on.
say_to_wav "$LONG_TEXT" "$OUT/long.wav"

echo "  short.wav / short.mp3 / short.m4a  one chunk, three formats"
echo "  long.wav                           several chunks, cut on the pauses"

echo "Edge cases:"

# Rejected at the door. Nothing should reach the queue.
: > "$EDGE/empty.wav"
head -c 200 /dev/urandom > "$EDGE/garbage.wav"
ffmpeg "${Q[@]}" -f lavfi -i "testsrc=size=320x240:rate=15:duration=3" -an "$EDGE/video-no-audio.mp4"
echo "  empty.wav                          zero bytes            -> 415"
echo "  garbage.wav                        random bytes, wav name -> 415"
echo "  video-no-audio.mp4                 video with no sound   -> 415"

# Accepted, but awkward.
ffmpeg "${Q[@]}" -f lavfi -i "sine=frequency=440:duration=0.3" "$EDGE/tiny.wav"
ffmpeg "${Q[@]}" -f lavfi -i "anullsrc=r=16000:cl=mono:d=5" "$EDGE/silence.wav"
ffmpeg "${Q[@]}" -i "$OUT/short.wav" -ac 2 -ar 48000 "$EDGE/stereo-48k.wav"
ffmpeg "${Q[@]}" -f lavfi -i "testsrc=size=320x240:rate=15:duration=4" \
  -f lavfi -i "sine=frequency=500:duration=4" -shortest "$EDGE/video-with-audio.mp4"
echo "  tiny.wav                           0.3s, shorter than a chunk"
echo "  silence.wav                        5s of nothing - whisper invents text here"
echo "  stereo-48k.wav                     wrong rate and channels, must be converted"
echo "  video-with-audio.mp4               audio has to be pulled out of the video"

echo
echo "Written to $OUT:"
ls -1 "$OUT" | sed 's/^/  /'
ls -1 "$EDGE" | sed 's/^/  edge\//'
