import { parseSilenceLog, planChunks, type SilenceInterval } from "../../src/audio/chunk-planner";

const OPTIONS = { maxChunkSeconds: 30, overlapSeconds: 1.5 };

describe("parseSilenceLog", () => {
  it("pairs each silence_start with its silence_end", () => {
    const stderr = [
      "[silencedetect @ 0x1] silence_start: 4.2",
      "[silencedetect @ 0x1] silence_end: 5.1 | silence_duration: 0.9",
      "[silencedetect @ 0x1] silence_start: 12.75",
      "[silencedetect @ 0x1] silence_end: 13.4 | silence_duration: 0.65",
    ].join("\n");

    expect(parseSilenceLog(stderr, 30)).toEqual([
      { start: 4.2, end: 5.1 },
      { start: 12.75, end: 13.4 },
    ]);
  });

  it("closes a silence still open at end of file", () => {
    const stderr = "silence_start: 27.5";
    expect(parseSilenceLog(stderr, 30)).toEqual([{ start: 27.5, end: 30 }]);
  });

  it("clamps a negative silence_start to zero", () => {
    // ffmpeg can report a small negative start on the very first frame.
    expect(parseSilenceLog("silence_start: -0.02\nsilence_end: 1.0", 30)).toEqual([
      { start: 0, end: 1.0 },
    ]);
  });

  it("returns nothing for audio with no detected silence", () => {
    expect(parseSilenceLog("[out#0] video:0kB audio:100kB", 30)).toEqual([]);
  });
});

describe("planChunks", () => {
  it("keeps short audio as a single chunk", () => {
    expect(planChunks(12, [], OPTIONS)).toEqual([{ index: 0, start: 0, end: 12, hardCut: false }]);
  });

  it("cuts in the middle of a silence rather than at the window edge", () => {
    const silences: SilenceInterval[] = [{ start: 25, end: 27 }];
    const [first] = planChunks(50, silences, OPTIONS);

    expect(first!.end).toBe(26); // midpoint of the silence, not 30
    expect(first!.hardCut).toBe(false);
  });

  it("does not overlap when it cut on a silence, because nothing was lost", () => {
    const plan = planChunks(50, [{ start: 25, end: 27 }], OPTIONS);
    expect(plan[1]!.start).toBe(plan[0]!.end);
  });

  it("hard-cuts and overlaps when there is no silence to use", () => {
    const plan = planChunks(50, [], OPTIONS);

    expect(plan[0]).toEqual({ index: 0, start: 0, end: 30, hardCut: true });
    // The next chunk starts BEFORE the previous one ended, so no speech is lost
    // at the seam. The stitcher removes the resulting duplicates.
    expect(plan[1]!.start).toBe(28.5);
  });

  it("ignores a silence too early in the window to be worth cutting on", () => {
    // A cut 2s in would produce a pointless 2s chunk and 48s still to go.
    const plan = planChunks(50, [{ start: 2, end: 2.5 }], OPTIONS);
    expect(plan[0]!.hardCut).toBe(true);
    expect(plan[0]!.end).toBe(30);
  });

  it("covers the whole file with no gaps", () => {
    const silences: SilenceInterval[] = [
      { start: 20, end: 21 },
      { start: 55, end: 56 },
      { start: 88, end: 89 },
    ];
    const plan = planChunks(120, silences, OPTIONS);

    expect(plan[0]!.start).toBe(0);
    expect(plan[plan.length - 1]!.end).toBe(120);
    for (let i = 1; i < plan.length; i += 1) {
      // Contiguous or overlapping - never a gap, which would silently drop audio.
      expect(plan[i]!.start).toBeLessThanOrEqual(plan[i - 1]!.end);
    }
  });

  it("always terminates and indexes sequentially", () => {
    const plan = planChunks(3_600, [], OPTIONS);
    expect(plan.length).toBeGreaterThan(100);
    plan.forEach((entry, i) => expect(entry.index).toBe(i));
  });
});
