import * as fs from "node:fs/promises";
import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Logger } from "@nestjs/common";
import { Job as BullJob, UnrecoverableError } from "bullmq";
import { ChunkExtractorService } from "../../audio/chunk-extractor.service";
import { PermanentTranscriptionError, TRANSCRIBER, type Transcriber } from "../../transcribe/transcriber";
import type { ChunkPlanEntry } from "../../types";
import { JobPaths } from "../job-paths.service";
import { CHUNK_QUEUE, WORKER_CONCURRENCY } from "../queues";
import type { ChunkJobData } from "../queues";
import { ChunkStoreService } from "../store/chunk-store.service";
import { JobStoreService } from "../store/job-store.service";
import { FinalizerService } from "./finalizer.service";
import { recordTerminalFailure } from "./terminal-failure";

/**
 * Step 2: transcribe one chunk, save it, and if it was the last one, join
 * everything together.
 *
 * How many of these run at once is set by CPU cores, not by how many people are
 * uploading. whisper is CPU heavy, so running more than you have cores does not
 * get more done, it just makes each one slower.
 */
@Processor(CHUNK_QUEUE, { concurrency: WORKER_CONCURRENCY })
export class ChunkProcessor extends WorkerHost {
  private readonly logger = new Logger(ChunkProcessor.name);

  constructor(
    @Inject(TRANSCRIBER) private readonly transcriber: Transcriber,
    private readonly jobs: JobStoreService,
    private readonly chunks: ChunkStoreService,
    private readonly extractor: ChunkExtractorService,
    private readonly finalizer: FinalizerService,
    private readonly paths: JobPaths,
  ) {
    super();
  }

  async process(bull: BullJob<ChunkJobData>): Promise<void> {
    const { jobId, chunkIndex } = bull.data;

    const job = await this.jobs.get(jobId);
    if (!job) throw new UnrecoverableError(`job ${jobId} no longer exists`);
    if (job.status === "cancelled") return;

    // Already transcribed. This is what lets a retry of a 200 chunk file pick
    // up at chunk 180 instead of starting the file again.
    if (await this.chunks.isDone(jobId, chunkIndex)) {
      await this.finalizer.finalizeIfComplete(jobId);
      return;
    }

    const plan = await this.chunks.getPlan(jobId);
    const chunk = plan.find((entry) => entry.index === chunkIndex);
    if (!chunk) throw new UnrecoverableError(`no plan for chunk ${chunkIndex} of job ${jobId}`);

    const chunksDone = await this.transcribeChunk(jobId, chunk);

    // Nothing is written to the job here on purpose. Progress is counted from
    // the results when someone asks, so two workers finishing at the same
    // moment cannot overwrite each other - or overwrite a cancel that landed
    // in between.
    this.logger.log(`${jobId} chunk ${chunkIndex + 1}/${plan.length} (${chunksDone} done)`);

    await this.finalizer.finalizeIfComplete(jobId);
  }

  /** Returns how many chunks of this job are now done. */
  private async transcribeChunk(jobId: string, chunk: ChunkPlanEntry): Promise<number> {
    const chunkFile = this.paths.chunk(jobId, chunk.index);

    try {
      await this.extractor.extract(this.paths.converted(jobId), chunkFile, chunk.start, chunk.end);
      const segments = await this.transcriber.transcribe(chunkFile);

      return await this.chunks.save(jobId, chunk.index, segments);
    } catch (err) {
      if (err instanceof PermanentTranscriptionError) {
        // This file will never work. Fail it once, save why, never retry.
        await this.jobs.fail(jobId, "UNDECODABLE_AUDIO", err.message, true);
        throw new UnrecoverableError(err.message);
      }

      throw err; // might work next time, so let the queue retry it
    } finally {
      await fs.rm(chunkFile, { force: true }).catch(() => undefined);
    }
  }

  @OnWorkerEvent("failed")
  async onFailed(bull: BullJob<ChunkJobData> | undefined, err: Error): Promise<void> {
    await recordTerminalFailure(this.jobs, this.logger, bull, err);
  }
}
