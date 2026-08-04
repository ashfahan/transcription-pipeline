import type { ChunkPlanEntry, Segment, TranscriptResult } from "../../types";

export interface ChunkResult {
  plan: ChunkPlanEntry;
  segments: Segment[];
}

/**
 * Moves a chunk's timestamps into the timeline of the original file.
 *
 * Every chunk starts its own clock at zero, because it is its own little audio
 * file. Forget this and the transcript reads perfectly while every timestamp is
 * wrong. Nothing crashes, so nothing tells you.
 */
export function applyOffset(segments: Segment[], offsetSeconds: number): Segment[] {
  return segments.map((segment) => ({
    ...segment,
    start: round(segment.start + offsetSeconds),
    end: round(segment.end + offsetSeconds),
  }));
}

/** Joins the chunks into one transcript and drops what got transcribed twice. */
export function stitch(results: ChunkResult[]): TranscriptResult {
  const inOrder = [...results].sort((a, b) => a.plan.index - b.plan.index);
  const segments: Segment[] = [];
  let coveredUntil = 0;

  for (const { plan, segments: chunkSegments } of inOrder) {
    for (const segment of applyOffset(chunkSegments, plan.start)) {
      if (isAlreadyCovered(segment, coveredUntil)) continue;
      if (repeatsPrevious(segment, segments[segments.length - 1])) continue;

      segments.push(segment);
    }

    coveredUntil = Math.max(coveredUntil, plan.end);
  }

  return { text: joinText(segments), segments };
}

/** Sits entirely inside audio an earlier chunk already transcribed. */
function isAlreadyCovered(segment: Segment, coveredUntil: number): boolean {
  return segment.end <= coveredUntil + 0.01;
}

/**
 * Overlaps the previous segment in time AND says the same thing.
 *
 * Both checks are needed. Time alone is not enough, because the model rarely
 * picks the same boundaries twice. Text alone is not enough either, because
 * someone genuinely repeating themselves later is not a duplicate.
 */
function repeatsPrevious(segment: Segment, previous: Segment | undefined): boolean {
  if (!previous) return false;

  const overlapsInTime = segment.start < previous.end - 0.01;
  return overlapsInTime && sameWords(previous.text, segment.text);
}

function sameWords(a: string, b: string): boolean {
  return normalize(a) === normalize(b);
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function joinText(segments: Segment[]): string {
  return segments
    .map((segment) => segment.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function round(seconds: number): number {
  return Number(seconds.toFixed(3));
}
