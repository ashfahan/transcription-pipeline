import { applyOffset, stitch } from "../../src/jobs/pipeline/stitcher";
import type { ChunkPlanEntry, Segment } from "../../src/types";

const segment = (start: number, end: number, text: string): Segment => ({
  start,
  end,
  text,
  confidence: 0.9,
});

const plan = (index: number, start: number, end: number, hardCut = false): ChunkPlanEntry => ({
  index,
  start,
  end,
  hardCut,
});

describe("applyOffset", () => {
  it("shifts a chunk's local timestamps into the original timeline", () => {
    const shifted = applyOffset([segment(0, 2, "hello"), segment(2, 4, "world")], 30);
    expect(shifted.map((s) => [s.start, s.end])).toEqual([
      [30, 32],
      [32, 34],
    ]);
  });

  it("leaves the text and confidence untouched", () => {
    const [only] = applyOffset([segment(0, 1, "hello")], 5);
    expect(only!.text).toBe("hello");
    expect(only!.confidence).toBe(0.9);
  });
});

describe("stitch", () => {
  it("offsets every chunk after the first", () => {
    const result = stitch([
      { plan: plan(0, 0, 30), segments: [segment(0, 5, "first")] },
      // The second chunk reported its own clock starting at zero.
      { plan: plan(1, 30, 60), segments: [segment(0, 5, "second")] },
    ]);

    expect(result.segments.map((s) => s.start)).toEqual([0, 30]);
    expect(result.text).toBe("first second");
  });

  it("reorders chunks that completed out of order", () => {
    // Workers run concurrently, so results arrive in whatever order they finish.
    const result = stitch([
      { plan: plan(2, 60, 90), segments: [segment(0, 5, "third")] },
      { plan: plan(0, 0, 30), segments: [segment(0, 5, "first")] },
      { plan: plan(1, 30, 60), segments: [segment(0, 5, "second")] },
    ]);

    expect(result.text).toBe("first second third");
    expect(result.segments.map((s) => s.start)).toEqual([0, 30, 60]);
  });

  it("drops a repeated segment produced by an overlap", () => {
    const result = stitch([
      { plan: plan(0, 0, 30, true), segments: [segment(0, 10, "hello"), segment(25, 30, "the seam")] },
      // Chunk 1 starts at 28.5, so it re-transcribes the last 1.5s.
      { plan: plan(1, 28.5, 58.5), segments: [segment(-3.5, 1.5, "the seam"), segment(2, 6, "new words")] },
    ]);

    expect(result.text).toBe("hello the seam new words");
    expect(result.segments).toHaveLength(3);
  });

  it("keeps a genuine repetition that is not in an overlap", () => {
    // Someone actually said the same words twice, far apart.
    const result = stitch([
      { plan: plan(0, 0, 30), segments: [segment(0, 5, "yes exactly")] },
      { plan: plan(1, 30, 60), segments: [segment(10, 15, "yes exactly")] },
    ]);

    expect(result.segments).toHaveLength(2);
    expect(result.text).toBe("yes exactly yes exactly");
  });

  it("drops a segment lying entirely inside already-covered audio", () => {
    const result = stitch([
      { plan: plan(0, 0, 30, true), segments: [segment(0, 30, "everything")] },
      { plan: plan(1, 28.5, 58.5), segments: [segment(0, 1, "buried"), segment(5, 9, "kept")] },
    ]);

    expect(result.segments.map((s) => s.text)).toEqual(["everything", "kept"]);
  });

  it("produces monotonically non-decreasing timestamps", () => {
    const result = stitch([
      { plan: plan(0, 0, 30, true), segments: [segment(0, 12, "a"), segment(12, 30, "b")] },
      { plan: plan(1, 28.5, 58.5), segments: [segment(0, 4, "c"), segment(4, 20, "d")] },
    ]);

    for (let i = 1; i < result.segments.length; i += 1) {
      expect(result.segments[i]!.start).toBeGreaterThanOrEqual(result.segments[i - 1]!.start);
    }
  });

  it("handles an empty chunk without emitting stray whitespace", () => {
    const result = stitch([
      { plan: plan(0, 0, 30), segments: [] },
      { plan: plan(1, 30, 60), segments: [segment(0, 4, "only this")] },
    ]);

    expect(result.text).toBe("only this");
  });

  it("returns an empty transcript for no chunks at all", () => {
    expect(stitch([])).toEqual({ text: "", segments: [] });
  });
});
