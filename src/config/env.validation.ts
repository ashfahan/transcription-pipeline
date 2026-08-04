import * as Joi from "joi";

/**
 * The rules for every setting, checked when the app starts.
 *
 * All the defaults live here, in one place, instead of being scattered around
 * the code. If a value is wrong the app refuses to start and names the
 * variable, rather than failing strangely twenty minutes into a job.
 */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid("development", "test", "production").default("development"),

  PORT: Joi.number().port().default(3000),
  HOST: Joi.string().default("0.0.0.0"),

  REDIS_URL: Joi.string().uri({ scheme: ["redis", "rediss"] }).default("redis://127.0.0.1:6379"),

  DATA_DIR: Joi.string().default("./data"),

  TRANSCRIBER: Joi.string().valid("whisper-cpp", "mock").default("whisper-cpp"),
  WHISPER_BIN: Joi.string().default("whisper-cli"),
  WHISPER_MODEL: Joi.string().default("./models/ggml-base.en.bin"),
  WHISPER_LANG: Joi.string().default("en"),
  WHISPER_THREADS: Joi.number().integer().min(1).default(4),

  MAX_CHUNK_SECONDS: Joi.number().positive().default(30),
  // Must stay below the chunk length, or an overlapping chunk could start
  // before the previous one did and the plan would never advance.
  CHUNK_OVERLAP_SECONDS: Joi.number().min(0).less(Joi.ref("MAX_CHUNK_SECONDS")).default(1.5),
  SILENCE_NOISE_DB: Joi.number().negative().default(-35),
  SILENCE_MIN_DURATION: Joi.number().positive().default(0.4),

  RUN_WORKERS: Joi.boolean().default(true),

  MAX_UPLOAD_BYTES: Joi.number().integer().positive().default(500 * 1024 * 1024),
  WORKER_CONCURRENCY: Joi.number().integer().min(1).default(2),
});
