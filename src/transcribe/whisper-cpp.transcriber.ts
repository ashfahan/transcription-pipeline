import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { promisify } from "node:util";
import { Inject, Injectable } from "@nestjs/common";
import { appConfig, type AppConfig } from "../config/configuration";
import type { Segment } from "../types";
import { PermanentTranscriptionError, type Transcriber } from "./transcriber";
import { parseWhisperJson } from "./whisper-json";

const run = promisify(execFile);

/** Errors meaning the file is simply not readable, so a retry cannot help. */
const WILL_NEVER_WORK = /failed to (read|open|compute)|invalid|unsupported/i;

/**
 * Runs whisper.cpp as a separate process.
 *
 * Running the model ourselves means no GPU needed, no per-minute bill, it works
 * offline, and the audio never leaves the machine. A separate process also
 * means a bad file kills that process instead of the API, and the heavy work
 * never blocks Node.
 */
@Injectable()
export class WhisperCppTranscriber implements Transcriber {
  readonly name = "whisper-cpp";

  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  /** Called at startup, so a missing model fails now and not mid-job. */
  async assertReady(): Promise<void> {
    try {
      await fs.access(this.config.whisperModel);
    } catch {
      throw new Error(
        `whisper model not found at ${this.config.whisperModel}. ` +
          `Run "pnpm run model" to download it, or set TRANSCRIBER=mock to run without one.`,
      );
    }
  }

  async transcribe(wavPath: string): Promise<Segment[]> {
    const outputBase = `${wavPath.replace(/\.wav$/i, "")}.whisper`;

    await this.runWhisper(wavPath, outputBase);

    return parseWhisperJson(await this.readOutput(`${outputBase}.json`));
  }

  private async runWhisper(wavPath: string, outputBase: string): Promise<void> {
    const { whisperBin, whisperModel, whisperLang, whisperThreads } = this.config;

    try {
      await run(
        whisperBin,
        [
          "-m", whisperModel,
          "-f", wavPath,
          "-l", whisperLang,
          "-t", String(whisperThreads),
          "-oj",
          "-ojf", // also give us per-word scores, which become segment confidence
          "-of", outputBase,
          "-np",
        ],
        { maxBuffer: 32 * 1024 * 1024 },
      );
    } catch (err) {
      const message = (err as Error).message;

      if (WILL_NEVER_WORK.test(message)) {
        throw new PermanentTranscriptionError(`whisper could not read the audio: ${message}`);
      }

      throw err;
    }
  }

  private async readOutput(jsonPath: string): Promise<string> {
    try {
      return await fs.readFile(jsonPath, "utf8");
    } catch {
      throw new Error(`whisper wrote no output at ${jsonPath}`);
    } finally {
      await fs.rm(jsonPath, { force: true }).catch(() => undefined);
    }
  }
}
