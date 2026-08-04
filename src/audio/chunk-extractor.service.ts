import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Inject, Injectable } from "@nestjs/common";
import { appConfig, type AppConfig } from "../config/configuration";
import type { ChunkPlanEntry } from "../types";
import { planChunks, type SilenceInterval } from "./chunk-planner";

const run = promisify(execFile);

/** Decides where to cut the audio, then cuts the pieces out. */
@Injectable()
export class ChunkExtractorService {
  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  plan(durationSeconds: number, silences: SilenceInterval[]): ChunkPlanEntry[] {
    return planChunks(durationSeconds, silences, {
      maxChunkSeconds: this.config.maxChunkSeconds,
      overlapSeconds: this.config.chunkOverlapSeconds,
    });
  }

  /** Copies the audio out as-is. No re-encoding, it is already the right format. */
  async extract(input: string, output: string, start: number, end: number): Promise<void> {
    await run("ffmpeg", [
      "-hide_banner",
      "-loglevel", "error",
      "-nostdin",
      "-y",
      "-ss", start.toFixed(3),
      "-to", end.toFixed(3),
      "-i", input,
      "-c", "copy",
      output,
    ]);
  }
}
