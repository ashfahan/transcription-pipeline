/** One place that knows the key layout, so it can change in one place. */
export const TTL_SECONDS = 60 * 60 * 24 * 7;

export function key(jobId: string, suffix?: string): string {
  return suffix ? `job:${jobId}:${suffix}` : `job:${jobId}`;
}
