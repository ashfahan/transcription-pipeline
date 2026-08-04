import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import multipart from "@fastify/multipart";
import { VersioningType } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../src/app.module";

/**
 * End to end against the real HTTP server, the real queue and real ffmpeg -
 * only the speech model is swapped out, via TRANSCRIBER=mock. That is the point
 * of the Transcriber seam: every bug this pipeline can actually have lives in
 * the plumbing (offsets, overlaps, checkpoints, fan-out), and all of it runs
 * here without 148 MB of weights.
 *
 * Requires Redis and ffmpeg. `docker compose up -d redis`.
 */
describe("transcription pipeline (e2e)", () => {
  let app: NestFastifyApplication;
  let tmpDir: string;
  let samplePath: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "transcribe-e2e-"));

    process.env.TRANSCRIBER = "mock";
    process.env.DATA_DIR = tmpDir;
    process.env.MAX_CHUNK_SECONDS = "10";
    process.env.WORKER_CONCURRENCY = "2";

    // A 25s tone with two clear silences in it, so the file must be chunked and
    // the chunker has real silences to cut on.
    samplePath = path.join(tmpDir, "sample.wav");
    execFileSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=8",
      "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1",
      "-f", "lavfi", "-i", "sine=frequency=660:duration=8",
      "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1",
      "-f", "lavfi", "-i", "sine=frequency=880:duration=7",
      "-filter_complex", "[0][1][2][3][4]concat=n=5:v=0:a=1",
      samplePath,
    ]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const server = () => app.getHttpServer();

  it("reports the configured transcriber on /healthz", async () => {
    const res = await request(server()).get("/healthz").expect(200);
    expect(res.body).toEqual({ ok: true, transcriber: "mock" });
  });

  it("rejects a request with no file", async () => {
    const res = await request(server())
      .post("/v1/transcribe")
      .set("content-type", "multipart/form-data; boundary=----none")
      .send("------none--\r\n")
      .expect(400);
    expect(res.body.error.code).toBe("NO_FILE");
  });

  it("rejects a file ffprobe cannot decode, before queueing any work", async () => {
    const bogus = path.join(tmpDir, "bogus.mp3");
    fs.writeFileSync(bogus, "this is definitely not audio");

    const res = await request(server()).post("/v1/transcribe").attach("file", bogus).expect(415);

    expect(res.body.error.code).toBe("UNSUPPORTED_AUDIO");
    // The message must not leak internal storage paths back to the caller.
    expect(res.body.error.message).not.toContain(tmpDir);
  });

  it("404s for an unknown job", async () => {
    const res = await request(server()).get("/v1/jobs/does-not-exist").expect(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("accepts an upload, chunks it, and stitches a transcript with ordered timestamps", async () => {
    const accepted = await request(server()).post("/v1/transcribe").attach("file", samplePath).expect(202);

    expect(accepted.body.jobId).toBeDefined();
    expect(accepted.body.status).toBe("queued");
    expect(accepted.body.durationSeconds).toBeGreaterThan(20);

    const done = await pollUntilComplete(accepted.body.jobId);

    expect(done.status).toBe("completed");
    // 25s of audio at a 10s window has to have been split.
    expect(done.progress.chunksTotal).toBeGreaterThan(1);
    expect(done.progress.chunksDone).toBe(done.progress.chunksTotal);
    expect(done.progress.ratio).toBe(1);

    expect(done.segments.length).toBeGreaterThan(1);
    expect(done.text.length).toBeGreaterThan(0);

    // The real assertion: timestamps are in the ORIGINAL file's timeline, so
    // they keep rising across chunk boundaries instead of resetting to zero.
    const starts = done.segments.map((s: { start: number }) => s.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(Math.max(...starts)).toBeGreaterThan(10);

    for (const segment of done.segments) {
      expect(segment.end).toBeGreaterThanOrEqual(segment.start);
    }
  }, 60_000);

  it("treats a repeat upload with the same Idempotency-Key as one piece of work", async () => {
    // Unique per run on purpose: de-duplication is durable (the queue keeps
    // completed job ids), so a fixed key would make the SECOND run of this
    // suite dedupe against the first run's job and never process anything.
    const key = `e2e-idempotency-${randomUUID()}`;
    const first = await request(server())
      .post("/v1/transcribe")
      .set("Idempotency-Key", key)
      .attach("file", samplePath)
      .expect(202);
    const second = await request(server())
      .post("/v1/transcribe")
      .set("Idempotency-Key", key)
      .attach("file", samplePath)
      .expect(202);

    await pollUntilComplete(first.body.jobId);

    // The retry did not get a second ingest job, so it never starts processing.
    const duplicate = await request(server()).get(`/v1/jobs/${second.body.jobId}`).expect(200);
    expect(duplicate.body.status).toBe("queued");
    expect(duplicate.body.progress.chunksTotal).toBe(0);
  }, 60_000);

  it("cancels a job and refuses to cancel a finished one", async () => {
    const accepted = await request(server()).post("/v1/transcribe").attach("file", samplePath).expect(202);

    const cancelled = await request(server()).delete(`/v1/jobs/${accepted.body.jobId}`).expect(200);
    expect(cancelled.body.status).toBe("cancelled");

    const completed = await request(server()).post("/v1/transcribe").attach("file", samplePath).expect(202);
    await pollUntilComplete(completed.body.jobId);

    const conflict = await request(server()).delete(`/v1/jobs/${completed.body.jobId}`).expect(409);
    expect(conflict.body.error.code).toBe("ALREADY_COMPLETED");
  }, 60_000);

  async function pollUntilComplete(jobId: string, timeoutMs = 45_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await request(server()).get(`/v1/jobs/${jobId}`).expect(200);
      if (res.body.status === "completed") return res.body;
      if (res.body.status === "failed") throw new Error(`job failed: ${JSON.stringify(res.body.error)}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`job ${jobId} did not complete within ${timeoutMs}ms`);
  }
});
