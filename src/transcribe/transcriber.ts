import type { Segment } from "../types";

/** Injection token for whichever engine is configured. */
export const TRANSCRIBER = Symbol("TRANSCRIBER");

/**
 * The point of this interface: the speech engine is a setting, not a decision
 * we are stuck with. whisper.cpp is one version. The fake one used in tests is
 * another. A paid API like Deepgram would be a third. A small Python service
 * reading from the same queue would be a fourth. Nothing else would change.
 *
 * The code that transcribes a chunk asks for TRANSCRIBER and never finds out
 * which one it got. That is what lets the tests run the whole pipeline with no
 * model on disk.
 */
export interface Transcriber {
  readonly name: string;
  /** `wavPath` is always 16 kHz mono 16-bit PCM - normalization happened at the edge. */
  transcribe(wavPath: string): Promise<Segment[]>;
}

/** Thrown when the input is genuinely undecodable - retrying it will never help. */
export class PermanentTranscriptionError extends Error {
  readonly permanent = true;
  constructor(message: string) {
    super(message);
    this.name = "PermanentTranscriptionError";
  }
}
