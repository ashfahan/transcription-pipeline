/**
 * Two queues, not one. The first converts the file and plans the cuts, then
 * adds one job to the second queue per chunk.
 *
 * That split is what gives us chunks running on several workers at once, a
 * retry that costs one chunk instead of the whole file, and a real
 * "4 of 12 done" number to show as progress.
 */
export const INGEST_QUEUE = "ingest";
export const CHUNK_QUEUE = "chunk";

export interface IngestJobData {
  jobId: string;
}

export interface ChunkJobData {
  jobId: string;
  chunkIndex: number;
}

/**
 * Read straight from the environment, not injected. Both of these are needed
 * while the module is still being defined, before the app exists to inject
 * anything.
 */
export const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);

/**
 * Whether this process should transcribe, or only serve the API.
 *
 * Both by default, which is the easy way to run it. Set RUN_WORKERS=false and
 * the process still accepts uploads and answers status, but does no
 * transcribing - that is the API half of a split deployment.
 */
export const RUN_WORKERS = process.env.RUN_WORKERS !== "false";

/**
 * Three tries with a growing gap between them. That covers the failures that
 * might work next time: a worker died, storage timed out, ran out of memory.
 *
 * Failures that can never work do not come through here. They stop on the
 * first try.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 2_000 },
  removeOnComplete: 1_000,
  removeOnFail: 5_000,
};
