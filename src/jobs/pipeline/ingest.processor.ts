import * as fs from "node:fs/promises";
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job as BullJob, Queue, UnrecoverableError } from "bullmq";
import { ChunkExtractorService } from "../../audio/chunk-extractor.service";
import { NormalizerService } from "../../audio/normalizer.service";
import { JobPaths } from "../job-paths.service";
import { CHUNK_QUEUE, INGEST_QUEUE, WORKER_CONCURRENCY } from "../queues";
import type { ChunkJobData, IngestJobData } from "../queues";
import { ChunkStoreService } from "../store/chunk-store.service";
import { JobStoreService } from "../store/job-store.service";
import { recordTerminalFailure } from "./terminal-failure";

/**
 * Step 1: convert the audio, work out where to cut it, queue one job per chunk.
 * No transcribing happens here.
 */
@Processor(INGEST_QUEUE, { concurrency: WORKER_CONCURRENCY })
export class IngestProcessor extends WorkerHost {
  private readonly logger = new Logger(IngestProcessor.name);

  constructor(
    @InjectQueue(CHUNK_QUEUE) private readonly chunkQueue: Queue<ChunkJobData>,
    private readonly jobs: JobStoreService,
    private readonly chunks: ChunkStoreService,
    private readonly normalizer: NormalizerService,
    private readonly extractor: ChunkExtractorService,
    private readonly paths: JobPaths,
  ) {
    super();
  }

  async process(bull: BullJob<IngestJobData>): Promise<void> {
    const { jobId } = bull.data;

    const job = await this.jobs.get(jobId);
    if (!job) throw new UnrecoverableError(`job ${jobId} no longer exists`);
    if (job.status === "cancelled") return;

    await this.jobs.setStatus(jobId, "processing");
    await fs.mkdir(this.paths.folder(jobId), { recursive: true });

    const { durationSeconds, silences } = await this.normalizer.normalize(
      job.sourceKey,
      this.paths.converted(jobId),
    );

    const plan = this.extractor.plan(durationSeconds, silences);

    await this.chunks.savePlan(jobId, plan);
    await this.jobs.patch(jobId, { durationSeconds, chunksTotal: plan.length });
    await this.queueEveryChunk(jobId, plan);

    this.logger.log(
      `ingested ${jobId}: ${durationSeconds.toFixed(1)}s, ${silences.length} silences, ${plan.length} chunks`,
    );
  }

  private async queueEveryChunk(jobId: string, plan: ChunkPlanLike[]): Promise<void> {
    await this.chunkQueue.addBulk(
      plan.map((chunk) => ({
        name: "transcribe-chunk",
        data: { jobId, chunkIndex: chunk.index },
        // A fixed id, so running ingest twice cannot queue the same chunk twice.
        opts: { jobId: `${jobId}-${chunk.index}` },
      })),
    );
  }

  @OnWorkerEvent("failed")
  async onFailed(bull: BullJob<IngestJobData> | undefined, err: Error): Promise<void> {
    await recordTerminalFailure(this.jobs, this.logger, bull, err);
  }
}

interface ChunkPlanLike {
  index: number;
}
