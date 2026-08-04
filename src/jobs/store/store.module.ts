import { Module } from "@nestjs/common";
import { ChunkStoreService } from "./chunk-store.service";
import { JobStoreService } from "./job-store.service";

/** Saving and loading data. The only place that knows Redis is involved. */
@Module({
  providers: [JobStoreService, ChunkStoreService],
  exports: [JobStoreService, ChunkStoreService],
})
export class StoreModule {}
