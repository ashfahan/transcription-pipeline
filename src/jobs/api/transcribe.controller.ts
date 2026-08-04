import { Controller, HttpCode, Post, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { NoFileError } from "../../common/errors";
import { UploadService } from "../pipeline/upload.service";

/**
 * Upload. Thin on purpose - no try/catch and no status codes, because every
 * error carries its own and one filter renders them.
 */
@Controller({ path: "transcribe", version: "1" })
export class TranscribeController {
  constructor(private readonly uploads: UploadService) {}

  @Post()
  @HttpCode(202) // accepted, not done: the work is on the queue
  async upload(@Req() request: FastifyRequest) {
    const file = await request.file();
    if (!file) throw new NoFileError();

    const header = request.headers["idempotency-key"];
    const job = await this.uploads.accept(file, typeof header === "string" ? header : undefined);

    return {
      jobId: job.id,
      status: job.status,
      durationSeconds: job.durationSeconds,
      statusUrl: `/v1/jobs/${job.id}`,
    };
  }
}
