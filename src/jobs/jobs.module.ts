import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { AudioModule } from "../audio/audio.module";
import { TranscribeModule } from "../transcribe/transcribe.module";
import { JobsController } from "./api/jobs.controller";
import { TranscribeController } from "./api/transcribe.controller";
import { JobPaths } from "./job-paths.service";
import { ChunkProcessor } from "./pipeline/chunk.processor";
import { FinalizerService } from "./pipeline/finalizer.service";
import { IngestProcessor } from "./pipeline/ingest.processor";
import { UploadService } from "./pipeline/upload.service";
import { CHUNK_QUEUE, DEFAULT_JOB_OPTIONS, INGEST_QUEUE, RUN_WORKERS } from "./queues";
import { StoreModule } from "./store/store.module";

/**
 * The whole life of a job. api/ takes the requests, pipeline/ does the work,
 * store/ keeps the data.
 *
 * The two workers are registered here like any other class, which is how they
 * end up with the same speech engine the rest of the app was configured with.
 */
@Module({
  imports: [
    AudioModule,
    TranscribeModule,
    StoreModule,
    BullModule.registerQueue(
      { name: INGEST_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: CHUNK_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  controllers: [TranscribeController, JobsController],
  providers: [
    JobPaths,
    UploadService,
    FinalizerService,
    // Left out when RUN_WORKERS=false, so an API-only process never picks a
    // job off the queue. The workers are just classes; not registering them
    // is all it takes.
    ...(RUN_WORKERS ? [IngestProcessor, ChunkProcessor] : []),
  ],
})
export class JobsModule {}
