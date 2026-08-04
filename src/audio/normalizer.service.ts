import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { promisify } from "node:util";
import { Inject, Injectable } from "@nestjs/common";
import { appConfig, type AppConfig } from "../config/configuration";
import { parseSilenceLog, type SilenceInterval } from "./chunk-planner";
import { pcmWavDuration } from "./wav";

const run = promisify(execFile);

export interface NormalizedAudio {
  durationSeconds: number;
  silences: SilenceInterval[];
}

/**
 * Converts any audio file to one standard format: 16 kHz mono WAV.
 *
 * That is what whisper wants, and it means no other part of the app has to know
 * that mp3, m4a, flac, ogg, opus and webm exist. Resampling and a proper stereo
 * downmix are the two parts that matter for accuracy.
 */
@Injectable()
export class NormalizerService {
  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  /**
   * Converts the file and finds the silences in one ffmpeg run.
   *
   * These were two runs, each reading the whole file. Finding silences is just
   * a filter, so it can ride along on the conversion. Same result, half the work.
   */
  async normalize(input: string, output: string): Promise<NormalizedAudio> {
    const { targetChannels, targetSampleRate, silenceNoiseDb, silenceMinDuration } = this.config;

    const { stderr } = await run(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i", input,
        "-vn",
        "-map", "0:a:0",
        "-af", `silencedetect=noise=${silenceNoiseDb}dB:d=${silenceMinDuration}`,
        "-ac", String(targetChannels),
        "-ar", String(targetSampleRate),
        "-c:a", "pcm_s16le",
        output,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );

    const durationSeconds = await this.durationOf(output);

    return { durationSeconds, silences: parseSilenceLog(stderr, durationSeconds) };
  }

  /** Reads the length from the WAV header, rather than running ffmpeg again. */
  async durationOf(wavPath: string): Promise<number> {
    const file = await fs.open(wavPath, "r");

    try {
      const header = Buffer.alloc(4096);
      const { bytesRead } = await file.read(header, 0, header.length, 0);

      return pcmWavDuration(
        header.subarray(0, bytesRead),
        this.config.targetSampleRate,
        this.config.targetChannels,
      );
    } finally {
      await file.close();
    }
  }
}
