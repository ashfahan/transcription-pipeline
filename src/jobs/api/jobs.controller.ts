import { Controller, Delete, Get, Param } from "@nestjs/common";
import { JobAlreadyCompletedError, JobNotFoundError } from "../../common/errors";
import { ChunkStoreService } from "../store/chunk-store.service";
import { JobStoreService } from "../store/job-store.service";
import { toJobResponse } from "./job-response";

/** Status and cancellation. */
@Controller({ path: "jobs", version: "1" })
export class JobsController {
  constructor(
    private readonly jobs: JobStoreService,
    private readonly chunks: ChunkStoreService,
  ) {}

  /** Status, progress as chunks done over total, transcript once it is ready. */
  @Get(":id")
  async status(@Param("id") id: string) {
    const job = await this.jobs.get(id);
    if (!job) throw new JobNotFoundError();

    const [chunksDone, result] = await Promise.all([
      this.chunks.doneCount(id),
      job.status === "completed" ? this.chunks.getResult(id) : Promise.resolve(null),
    ]);

    return toJobResponse(job, chunksDone, result);
  }

  /** Cancel. Workers check the flag between chunks. */
  @Delete(":id")
  async cancel(@Param("id") id: string) {
    const job = await this.jobs.get(id);
    if (!job) throw new JobNotFoundError();
    if (job.status === "completed") throw new JobAlreadyCompletedError();

    await this.jobs.setStatus(id, "cancelled");
    return { jobId: id, status: "cancelled" };
  }
}
