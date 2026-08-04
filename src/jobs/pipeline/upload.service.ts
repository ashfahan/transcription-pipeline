import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { Queue } from "bullmq";
import { ProbeService } from "../../audio/probe.service";
import { FileTooLargeError } from "../../common/errors";
import { appConfig, type AppConfig } from "../../config/configuration";
import type { Job } from "../../types";
import { JobPaths } from "../job-paths.service";
import { INGEST_QUEUE, type IngestJobData } from "../queues";
import { JobStoreService } from "../store/job-store.service";

/**
 * Everything between "the bytes arrive" and "the job is on the queue".
 * Nothing slow happens while the caller waits.
 */
@Injectable()
export class UploadService implements OnModuleInit {
  private readonly logger = new Logger(UploadService.name);

  constructor(
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    @InjectQueue(INGEST_QUEUE) private readonly ingestQueue: Queue<IngestJobData>,
    private readonly jobs: JobStoreService,
    private readonly probe: ProbeService,
    private readonly paths: JobPaths,
  ) {}

  // Done here rather than at startup, so it does not matter how the app was
  // launched - the tests and a workers-only process get the folders too.
  async onModuleInit(): Promise<void> {
    await fs.mkdir(this.config.uploadDir, { recursive: true });
    await fs.mkdir(this.config.workDir, { recursive: true });
  }

  async accept(file: MultipartFile, idempotencyKey?: string): Promise<Job> {
    const jobId = randomUUID();
    const sourceKey = await this.saveToStorage(file, jobId);
    const durationSeconds = await this.checkItIsAudio(sourceKey);

    const job = await this.createJob(jobId, file, sourceKey, durationSeconds);
    await this.queueIt(jobId, idempotencyKey);

    this.logger.log(`accepted ${jobId} (${file.filename}, ${durationSeconds.toFixed(1)}s)`);

    return job;
  }

  /**
   * Writes the upload to storage as it arrives.
   *
   * Reading it into memory first would be the obvious way to write this, and
   * the quickest way to crash the app. A few large uploads at once is all it
   * would take.
   */
  private async saveToStorage(file: MultipartFile, jobId: string): Promise<string> {
    const sourceKey = this.paths.upload(jobId, file.filename);

    try {
      await pipeline(file.file, createWriteStream(sourceKey));
    } catch (err) {
      await discard(sourceKey);
      throw err;
    }

    if (file.file.truncated) {
      await discard(sourceKey);
      throw new FileTooLargeError(`file is bigger than the ${this.config.maxUploadBytes} byte limit`);
    }

    return sourceKey;
  }

  /** Checked before anything is queued, so a bad file fails here with a clear message. */
  private async checkItIsAudio(sourceKey: string): Promise<number> {
    try {
      const { durationSeconds } = await this.probe.probe(sourceKey);
      return durationSeconds;
    } catch (err) {
      await discard(sourceKey);
      throw err;
    }
  }

  private async createJob(
    id: string,
    file: MultipartFile,
    sourceKey: string,
    durationSeconds: number,
  ): Promise<Job> {
    const { size } = await fs.stat(sourceKey);
    const now = new Date().toISOString();

    const job: Job = {
      id,
      status: "queued",
      filename: file.filename,
      mimeType: file.mimetype,
      bytes: size,
      sourceKey,
      durationSeconds,
      chunksTotal: 0,
      createdAt: now,
      updatedAt: now,
      error: null,
    };

    await this.jobs.create(job);

    return job;
  }

  /**
   * The idempotency key becomes the queue job id, so sending the same upload
   * twice does not pay to transcribe it twice. This lasts as long as the queue
   * remembers the job, not forever.
   */
  private async queueIt(jobId: string, idempotencyKey?: string): Promise<void> {
    const key = idempotencyKey ? safeQueueId(idempotencyKey) : jobId;
    await this.ingestQueue.add("ingest", { jobId }, { jobId: `ingest-${key}` });
  }
}

/** Queue ids cannot contain ":", and this value comes from the caller. */
function safeQueueId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
}

async function discard(filePath: string): Promise<void> {
  await fs.rm(filePath, { force: true }).catch(() => undefined);
}
