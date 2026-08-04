import type { ChunkPlanEntry } from "../types";

// Plain functions: no ffmpeg, no Nest, nothing to mock. Unit tested.

export interface SilenceInterval {
  start: number;
  end: number;
}

export interface PlanOptions {
  maxChunkSeconds: number;
  overlapSeconds: number;
}

/** Reads ffmpeg's silence output into a list of silences. */
export function parseSilenceLog(stderr: string, durationSeconds: number): SilenceInterval[] {
  const silences: SilenceInterval[] = [];
  let start: number | null = null;

  for (const line of stderr.split("\n")) {
    const started = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (started?.[1] !== undefined) {
      start = Math.max(0, Number(started[1]));
      continue;
    }

    const ended = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (ended?.[1] !== undefined && start !== null) {
      silences.push({ start, end: Number(ended[1]) });
      start = null;
    }
  }

  if (start !== null) silences.push({ start, end: durationSeconds }); // still silent at the end

  return silences;
}

/**
 * Decides where to cut the audio.
 *
 * Cutting on a timer would split words in half, and the model then mishears
 * both halves. So we cut in the middle of a silence instead. If someone talks
 * through the whole window we cut anyway, and start the next chunk slightly
 * earlier so no words fall through the gap. The stitcher removes the repeat.
 */
export function planChunks(
  durationSeconds: number,
  silences: SilenceInterval[],
  { maxChunkSeconds, overlapSeconds }: PlanOptions,
): ChunkPlanEntry[] {
  if (durationSeconds <= maxChunkSeconds) {
    return [{ index: 0, start: 0, end: durationSeconds, hardCut: false }];
  }

  const silenceMidpoints = silences
    .map((silence) => (silence.start + silence.end) / 2)
    .filter((time) => time > 0 && time < durationSeconds)
    .sort((a, b) => a - b);

  const chunks: ChunkPlanEntry[] = [];
  let start = 0;

  while (start < durationSeconds - 0.05) {
    const windowEnd = start + maxChunkSeconds;

    if (windowEnd >= durationSeconds) {
      chunks.push({ index: chunks.length, start, end: durationSeconds, hardCut: false });
      break;
    }

    const silenceCut = lastBetween(silenceMidpoints, start + maxChunkSeconds * MIN_CHUNK_FRACTION, windowEnd);
    const hardCut = silenceCut === null;
    const end = silenceCut ?? windowEnd;

    chunks.push({ index: chunks.length, start, end, hardCut });

    // Only overlap when we cut through speech. A cut inside a silence loses nothing.
    start = hardCut ? Math.max(end - overlapSeconds, start + 0.5) : end;
  }

  return chunks;
}

// Ignore silences in the first third of a window. A very short chunk costs a
// whole queue job and a whole model run to transcribe a few seconds.
const MIN_CHUNK_FRACTION = 0.35;

function lastBetween(values: number[], after: number, before: number): number | null {
  let found: number | null = null;

  for (const value of values) {
    if (value <= after) continue;
    if (value > before) break;
    found = value;
  }

  return found;
}
