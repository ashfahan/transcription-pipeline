import { meanTokenProbability, parseWhisperJson } from "../../src/transcribe/whisper-json";

describe("meanTokenProbability", () => {
  it("averages the per-token probabilities", () => {
    expect(meanTokenProbability([{ text: "he", p: 0.9 }, { text: "llo", p: 0.7 }])).toBe(0.8);
  });

  it("ignores whisper's special tokens", () => {
    // [_BEG_] carries a probability that says nothing about the transcript.
    expect(
      meanTokenProbability([
        { text: "[_BEG_]", p: 0.1 },
        { text: "hello", p: 0.9 },
      ]),
    ).toBe(0.9);
  });

  it("returns null rather than a fabricated number when there is nothing to average", () => {
    expect(meanTokenProbability(undefined)).toBeNull();
    expect(meanTokenProbability([])).toBeNull();
    expect(meanTokenProbability([{ text: "hello" }])).toBeNull();
  });
});

describe("parseWhisperJson", () => {
  const output = JSON.stringify({
    transcription: [
      {
        offsets: { from: 0, to: 3320 },
        text: " Hello there.",
        tokens: [
          { text: "[_BEG_]", p: 0.2 },
          { text: " Hello", p: 0.98 },
          { text: " there.", p: 0.94 },
        ],
      },
      { offsets: { from: 3320, to: 5000 }, text: "  ", tokens: [] },
      { offsets: { from: 5000, to: 7500 }, text: "Second segment", tokens: [{ text: "x", p: 0.5 }] },
    ],
  });

  it("converts whisper's millisecond offsets into seconds", () => {
    const [first] = parseWhisperJson(output);
    expect(first).toMatchObject({ start: 0, end: 3.32 });
  });

  it("trims the leading space whisper puts on every segment", () => {
    expect(parseWhisperJson(output)[0]!.text).toBe("Hello there.");
  });

  it("drops empty segments rather than emitting blank text", () => {
    expect(parseWhisperJson(output)).toHaveLength(2);
  });

  it("attaches a confidence derived from the real tokens", () => {
    expect(parseWhisperJson(output)[0]!.confidence).toBe(0.96);
  });

  it("survives output with no transcription at all", () => {
    expect(parseWhisperJson("{}")).toEqual([]);
  });
});
