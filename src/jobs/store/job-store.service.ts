import { Inject, Injectable } from "@nestjs/common";
import type IORedis from "ioredis";
import { REDIS } from "../../redis/redis.module";
import type { Job, JobStatus } from "../../types";
import { TTL_SECONDS, key } from "./redis-keys";

/**
 * The job itself. This is what you read when you check a job's status.
 *
 * It uses Redis so the project needs one thing running instead of two. In
 * production this would be Postgres: a jobs table, with the segments stored as
 * JSON, because the shape of a segment keeps growing (confidence today,
 * speaker names tomorrow) and that should not need a migration every time.
 *
 * Nothing outside this file touches the job's storage, so switching database
 * means changing one file.
 */
@Injectable()
export class JobStoreService {
  constructor(@Inject(REDIS) private readonly redis: IORedis) {}

  async create(job: Job): Promise<void> {
    await this.redis.set(key(job.id), JSON.stringify(job), "EX", TTL_SECONDS);
  }

  async get(id: string): Promise<Job | null> {
    const raw = await this.redis.get(key(id));
    return raw ? (JSON.parse(raw) as Job) : null;
  }

  async patch(id: string, patch: Partial<Job>): Promise<Job | null> {
    const current = await this.get(id);
    if (!current) return null;

    const next: Job = { ...current, ...patch, updatedAt: new Date().toISOString() };
    await this.redis.set(key(id), JSON.stringify(next), "EX", TTL_SECONDS);
    return next;
  }

  async setStatus(id: string, status: JobStatus): Promise<void> {
    await this.patch(id, { status });
  }

  /**
   * Record why a job failed on the job itself, so support can answer "why did
   * this file fail" without reading worker logs.
   */
  async fail(id: string, code: string, message: string, permanent: boolean): Promise<void> {
    await this.patch(id, { status: "failed", error: { code, message, permanent } });
  }
}
