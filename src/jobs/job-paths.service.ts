import * as path from "node:path";
import { Inject, Injectable } from "@nestjs/common";
import { appConfig, type AppConfig } from "../config/configuration";

/** Where a job's files live. Local folders here, storage keys in production. */
@Injectable()
export class JobPaths {
  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  folder(jobId: string): string {
    return path.join(this.config.workDir, jobId);
  }

  /** The converted 16 kHz mono file the chunks are cut from. */
  converted(jobId: string): string {
    return path.join(this.folder(jobId), "audio.wav");
  }

  chunk(jobId: string, index: number): string {
    return path.join(this.folder(jobId), `chunk-${String(index).padStart(5, "0")}.wav`);
  }

  upload(jobId: string, originalName: string): string {
    return path.join(this.config.uploadDir, `${jobId}${path.extname(originalName) || ".bin"}`);
  }
}
