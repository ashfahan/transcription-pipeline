import { pcmWavDuration } from "../../src/audio/wav";

/** Build a WAV header, optionally with a junk chunk before `data`. */
function header(dataBytes: number, extraChunks: Array<[string, number]> = []): Buffer {
  const parts: Buffer[] = [];

  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(0, 4);
  riff.write("WAVE", 8, "ascii");
  parts.push(riff);

  for (const [id, size] of extraChunks) {
    const chunk = Buffer.alloc(8 + size + (size % 2));
    chunk.write(id, 0, "ascii");
    chunk.writeUInt32LE(size, 4);
    parts.push(chunk);
  }

  const data = Buffer.alloc(8);
  data.write("data", 0, "ascii");
  data.writeUInt32LE(dataBytes, 4);
  parts.push(data);

  return Buffer.concat(parts);
}

describe("pcmWavDuration", () => {
  // 16 kHz mono 16-bit = 32000 bytes per second.
  it("computes duration from the data chunk size", () => {
    expect(pcmWavDuration(header(32_000), 16_000, 1)).toBe(1);
    expect(pcmWavDuration(header(320_000), 16_000, 1)).toBe(10);
  });

  it("finds the data chunk past a LIST chunk instead of assuming a 44-byte header", () => {
    // This is the real-world case: ffmpeg writes LIST/INFO metadata first, and
    // an assumed header offset would silently return the wrong duration.
    const withMetadata = header(320_000, [
      ["fmt ", 16],
      ["LIST", 26],
    ]);
    expect(pcmWavDuration(withMetadata, 16_000, 1)).toBe(10);
  });

  it("accounts for channel count", () => {
    expect(pcmWavDuration(header(320_000), 16_000, 2)).toBe(5);
  });

  it("rejects anything that is not a RIFF file", () => {
    expect(() => pcmWavDuration(Buffer.from("not a wav file at all"), 16_000, 1)).toThrow(/RIFF/);
  });

  it("rejects a header with no data chunk", () => {
    const truncated = header(32_000).subarray(0, 12);
    expect(() => pcmWavDuration(truncated, 16_000, 1)).toThrow(/no data chunk/);
  });
});
