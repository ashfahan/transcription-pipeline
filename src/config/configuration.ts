import * as path from "node:path";
import { registerAs, type ConfigType } from "@nestjs/config";

export type TranscriberKind = "whisper-cpp" | "mock";

/**
 * All the settings, as one object with real types on it. Code that needs a
 * setting asks for this object, rather than looking up strings by name and
 * hoping the type is right.
 *
 * There are no checks here on purpose. Every variable has already been checked
 * and given a default by env.validation.ts before this runs, so anything
 * missing or wrong has already stopped the app from starting.
 */
export const appConfig = registerAs("app", () => {
  const dataDir = path.resolve(process.env.DATA_DIR!);

  return {
    port: Number(process.env.PORT),
    host: process.env.HOST!,
    redisUrl: process.env.REDIS_URL!,

    dataDir,
    uploadDir: path.join(dataDir, "uploads"),
    workDir: path.join(dataDir, "work"),

    transcriber: process.env.TRANSCRIBER as TranscriberKind,
    whisperBin: process.env.WHISPER_BIN!,
    whisperModel: path.resolve(process.env.WHISPER_MODEL!),
    whisperLang: process.env.WHISPER_LANG!,
    whisperThreads: Number(process.env.WHISPER_THREADS),

    maxChunkSeconds: Number(process.env.MAX_CHUNK_SECONDS),
    chunkOverlapSeconds: Number(process.env.CHUNK_OVERLAP_SECONDS),
    silenceNoiseDb: Number(process.env.SILENCE_NOISE_DB),
    silenceMinDuration: Number(process.env.SILENCE_MIN_DURATION),

    maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES),
    workerConcurrency: Number(process.env.WORKER_CONCURRENCY),

    // Not configurable: this is the one internal audio format the whole
    // pipeline assumes, and it is what whisper wants.
    targetSampleRate: 16_000,
    targetChannels: 1,
  };
});

export type AppConfig = ConfigType<typeof appConfig>;
