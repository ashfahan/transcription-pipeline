import type { Job, JobStatus, Segment, TranscriptResult } from "../../types";

/**
 * What the API sends back for a job. This interface is the contract.
 *
 * It is also an allowlist. The stored job holds things the caller must never
 * see, like the path the upload was saved to, so fields are copied across one
 * by one rather than the job being returned as-is.
 */
export interface JobResponse {
  jobId: string;
  status: JobStatus;
  filename: string;
  durationSeconds: number | null;
  progress: {
    chunksDone: number;
    chunksTotal: number;
    ratio: number;
  };
  createdAt: string;
  updatedAt: string;

  /** Only when the job failed. */
  error?: Job["error"];

  /** Only when the job finished. */
  text?: string;
  segments?: Segment[];
}

/**
 * `chunksDone` is passed in rather than read off the job, because it is not
 * stored anywhere. It is counted from the results themselves at read time.
 */
export function toJobResponse(
  job: Job,
  chunksDone: number,
  result: TranscriptResult | null,
): JobResponse {
  const response: JobResponse = {
    jobId: job.id,
    status: job.status,
    filename: job.filename,
    durationSeconds: job.durationSeconds,
    progress: {
      chunksDone,
      chunksTotal: job.chunksTotal,
      ratio: job.chunksTotal ? Number((chunksDone / job.chunksTotal).toFixed(3)) : 0,
    },
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };

  if (job.status === "failed") {
    response.error = job.error;
  }

  // Left out entirely while the job is running, so nobody mistakes an empty
  // string for the finished transcript.
  if (job.status === "completed") {
    response.text = result?.text ?? "";
    response.segments = result?.segments ?? [];
  }

  return response;
}
