import type { Logger } from "@nestjs/common";
import type { Job as BullJob } from "bullmq";
import type { JobStoreService } from "../store/job-store.service";

/**
 * What both workers do when a job fails. Shared so they behave the same.
 *
 * The queue reports a failure on every attempt, so this only marks the job as
 * failed once the retries have actually run out. Individual failures are
 * normal and expected; what you alert on is the failure rate.
 */
export async function recordTerminalFailure(
  jobs: JobStoreService,
  logger: Logger,
  bull: BullJob<{ jobId?: string }> | undefined,
  err: Error,
): Promise<void> {
  if (!bull) return;

  const attemptsLeft = (bull.opts.attempts ?? 1) - bull.attemptsMade;
  logger.warn(`job ${bull.id} failed (attempts left: ${attemptsLeft}): ${err.message}`);
  if (attemptsLeft > 0) return;

  const jobId = bull.data?.jobId;
  if (!jobId) return;

  // A permanent failure already recorded its own, more specific reason.
  const existing = await jobs.get(jobId);
  if (existing?.status === "failed") return;

  await jobs.fail(jobId, "RETRIES_EXHAUSTED", err.message, false).catch(() => undefined);
}
