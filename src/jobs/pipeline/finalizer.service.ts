import * as fs from "node:fs/promises";
import { Injectable, Logger } from "@nestjs/common";
import { JobPaths } from "../job-paths.service";
import { ChunkStoreService } from "../store/chunk-store.service";
import { JobStoreService } from "../store/job-store.service";
import { stitch } from "./stitcher";

/**
 * Step 3: whichever worker finishes the last chunk joins everything together.
 * It takes a lock first, so two workers finishing at the same moment cannot
 * both decide they were last.
 */
@Injectable()
export class FinalizerService {
  private readonly logger = new Logger(FinalizerService.name);

  constructor(
    private readonly jobs: JobStoreService,
    private readonly chunks: ChunkStoreService,
    private readonly paths: JobPaths,
  ) {}

  async finalizeIfComplete(jobId: string): Promise<void> {
    const job = await this.jobs.get(jobId);
    if (!job || job.status === "cancelled" || job.status === "completed") return;
    if (job.chunksTotal === 0) return;

    const chunksDone = await this.chunks.doneCount(jobId);
    if (chunksDone < job.chunksTotal) return;

    if (!(await this.chunks.claimFinalize(jobId))) return;

    const plan = await this.chunks.getPlan(jobId);
    const results = await this.chunks.getAll(jobId, plan.length);

    if (results.some((segments) => segments === null)) {
      // A result went missing. Let a retry finish the job rather than writing
      // a transcript with a hole in it.
      await this.chunks.releaseFinalize(jobId);
      return;
    }

    const transcript = stitch(plan.map((chunk, index) => ({ plan: chunk, segments: results[index]! })));

    await this.chunks.saveResult(jobId, transcript);
    await this.jobs.patch(jobId, { status: "completed" });

    // The converted audio was only ever a working copy. The upload is kept.
    await fs.rm(this.paths.folder(jobId), { recursive: true, force: true }).catch(() => undefined);

    this.logger.log(`completed ${jobId} (${transcript.segments.length} segments)`);
  }
}
