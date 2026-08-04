import { Module } from "@nestjs/common";
import { ChunkExtractorService } from "./chunk-extractor.service";
import { NormalizerService } from "./normalizer.service";
import { ProbeService } from "./probe.service";

/** Everything that runs ffmpeg. Nothing in here knows what a job is. */
@Module({
  providers: [ProbeService, NormalizerService, ChunkExtractorService],
  exports: [ProbeService, NormalizerService, ChunkExtractorService],
})
export class AudioModule {}
