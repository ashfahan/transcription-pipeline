/**
 * How long is this WAV file, from its header.
 *
 * We converted this file ourselves, so we know its settings: length is the size
 * of the audio divided by the bytes per second. It looks for the audio chunk
 * rather than assuming where it starts, because ffmpeg sometimes writes extra
 * metadata first and assuming would be wrong with no error.
 */
export function pcmWavDuration(header: Buffer, sampleRate: number, channels: number): number {
  if (header.length < 12 || header.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("not a RIFF/WAV file");
  }

  let offset = 12; // past "RIFF", the size, and "WAVE"

  while (offset + 8 <= header.length) {
    const chunkId = header.toString("ascii", offset, offset + 4);
    const chunkSize = header.readUInt32LE(offset + 4);

    if (chunkId === "data") {
      return chunkSize / (sampleRate * channels * BYTES_PER_SAMPLE);
    }

    offset += 8 + chunkSize + (chunkSize % 2); // chunks are padded to even lengths
  }

  throw new Error("no data chunk found in WAV header");
}

const BYTES_PER_SAMPLE = 2;
