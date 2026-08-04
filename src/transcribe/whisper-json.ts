import type { Segment } from "../types";

/** The parts of whisper.cpp's `-oj -ojf` output we rely on. */
export interface WhisperJson {
  transcription?: Array<{
    offsets?: { from?: number; to?: number };
    text?: string;
    tokens?: Array<{ text?: string; p?: number }>;
  }>;
}

/** Pure, so the output contract can be tested without running the model. */
export function parseWhisperJson(raw: string): Segment[] {
  const parsed = JSON.parse(raw) as WhisperJson;

  return (parsed.transcription ?? [])
    .map((entry): Segment => {
      const from = entry.offsets?.from ?? 0;
      const to = entry.offsets?.to ?? from;
      return {
        start: from / 1000, // whisper reports milliseconds
        end: to / 1000,
        text: (entry.text ?? "").trim(),
        confidence: meanTokenProbability(entry.tokens),
      };
    })
    .filter((segment) => segment.text.length > 0);
}

/**
 * whisper does not give a confidence score per segment, but it does give one
 * per word. The average of the words is a good enough stand-in, and it lets
 * whoever uses the transcript ignore the weak parts.
 *
 * Returns null when there is nothing to average. A made-up confidence score is
 * worse than no score at all.
 */
export function meanTokenProbability(
  tokens: Array<{ text?: string; p?: number }> | undefined,
): number | null {
  if (!tokens?.length) return null;

  const probabilities = tokens
    .filter((token) => token.text && !SPECIAL_TOKEN.test(token.text))
    .map((token) => token.p)
    .filter((p): p is number => typeof p === "number");

  if (!probabilities.length) return null;

  const mean = probabilities.reduce((total, p) => total + p, 0) / probabilities.length;
  return Number(mean.toFixed(4));
}

const SPECIAL_TOKEN = /^\[_/; // [_BEG_], [_TT_...] and friends say nothing about the text
