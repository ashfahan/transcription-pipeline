import { Injectable } from "@nestjs/common";
import { ProbeService } from "../audio/probe.service";
import type { Segment } from "../types";
import type { Transcriber } from "./transcriber";

/**
 * A fake speech engine that returns made-up text. Set TRANSCRIBER=mock.
 *
 * With this, the whole pipeline still runs - upload, convert, split, queue,
 * offset, join back up - on a machine that has not downloaded 148 MB of model.
 *
 * It exists because almost every real bug in this system is in the plumbing
 * around the model, not in the model. The end-to-end tests use it.
 */
@Injectable()
export class MockTranscriber implements Transcriber {
  readonly name = "mock";

  constructor(private readonly probe: ProbeService) {}

  async transcribe(wavPath: string): Promise<Segment[]> {
    const { durationSeconds } = await this.probe.probe(wavPath);
    const segments: Segment[] = [];
    const step = 5;
    for (let start = 0; start < durationSeconds; start += step) {
      const end = Math.min(start + step, durationSeconds);
      segments.push({
        start,
        end,
        text: `[mock transcript ${start.toFixed(1)}s-${end.toFixed(1)}s]`,
        confidence: 1,
      });
    }
    return segments;
  }
}
