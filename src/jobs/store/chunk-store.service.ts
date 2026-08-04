import { Inject, Injectable } from "@nestjs/common";
import type IORedis from "ioredis";
import { REDIS } from "../../redis/redis.module";
import type { ChunkPlanEntry, Segment, TranscriptResult } from "../../types";
import { TTL_SECONDS, key } from "./redis-keys";

/**
 * Stores the cut plan, the result of each chunk, and the finished transcript.
 * Kept apart from JobStoreService because this is only written by workers,
 * while the job record is read every time someone checks the status.
 *
 * All the chunk results go in ONE Redis hash, one field per chunk number.
 * That small choice does three jobs at once:
 *
 *  - "how many are done" is just the size of the hash, so there is no separate
 *    counter that can get out of step with the results it is counting
 *  - a retry overwrites its own field and the size does not change, so running
 *    the same chunk twice is harmless with no locking needed
 *  - reading everything back to join it up is one call, not one per chunk
 */
@Injectable()
export class ChunkStoreService {
  constructor(@Inject(REDIS) private readonly redis: IORedis) {}

  /* ---------------------------------------------------------------- plan */

  async savePlan(jobId: string, plan: ChunkPlanEntry[]): Promise<void> {
    await this.redis.set(key(jobId, "plan"), JSON.stringify(plan), "EX", TTL_SECONDS);
  }

  async getPlan(jobId: string): Promise<ChunkPlanEntry[]> {
    const raw = await this.redis.get(key(jobId, "plan"));
    return raw ? (JSON.parse(raw) as ChunkPlanEntry[]) : [];
  }

  /* -------------------------------------------------------------- chunks */

  async isDone(jobId: string, index: number): Promise<boolean> {
    return (await this.redis.hexists(key(jobId, "chunks"), String(index))) === 1;
  }

  /**
   * Save a chunk's result and return how many chunks are now done.
   *
   * Keyed by chunk index, so re-running a chunk overwrites rather than appends.
   * That is what makes retrying a 200-chunk file resume at chunk 180 instead of
   * starting the file over.
   */
  async save(jobId: string, index: number, segments: Segment[]): Promise<number> {
    const chunks = key(jobId, "chunks");

    // One round trip. `exec()` only returns null when a WATCH aborts the
    // transaction, and we do not use WATCH.
    const replies = await this.redis
      .multi()
      .hset(chunks, String(index), JSON.stringify(segments))
      .expire(chunks, TTL_SECONDS)
      .hlen(chunks)
      .exec();

    return Number(replies?.[2]?.[1] ?? 0);
  }

  async doneCount(jobId: string): Promise<number> {
    return this.redis.hlen(key(jobId, "chunks"));
  }

  /** Every chunk result in one round trip, ordered by chunk index. */
  async getAll(jobId: string, count: number): Promise<Array<Segment[] | null>> {
    if (count === 0) return [];

    const stored = await this.redis.hgetall(key(jobId, "chunks"));
    return Array.from({ length: count }, (_, index) => {
      const raw = stored[String(index)];
      return raw ? (JSON.parse(raw) as Segment[]) : null;
    });
  }

  /* -------------------------------------------------------------- result */

  async saveResult(jobId: string, result: TranscriptResult): Promise<void> {
    await this.redis.set(key(jobId, "result"), JSON.stringify(result), "EX", TTL_SECONDS);
  }

  async getResult(jobId: string): Promise<TranscriptResult | null> {
    const raw = await this.redis.get(key(jobId, "result"));
    return raw ? (JSON.parse(raw) as TranscriptResult) : null;
  }

  /* ---------------------------------------------------------------- lock */

  /** SET NX, so two workers finishing the last chunk at once cannot both stitch. */
  async claimFinalize(jobId: string): Promise<boolean> {
    return (await this.redis.set(key(jobId, "finalizing"), "1", "EX", 300, "NX")) === "OK";
  }

  async releaseFinalize(jobId: string): Promise<void> {
    await this.redis.del(key(jobId, "finalizing"));
  }
}
