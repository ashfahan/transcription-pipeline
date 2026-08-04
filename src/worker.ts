import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { appConfig, type AppConfig } from "./config/configuration";
import { WhisperCppTranscriber } from "./transcribe/whisper-cpp.transcriber";

/**
 * Starts the workers on their own, with no web server.
 *
 * Transcribing is the slow, CPU heavy part, so in production this is what you
 * run more of. It shares one Redis with the API and needs no coordination:
 * start another one and it starts taking chunks off the queue.
 *
 * This is also why the settings are loaded inside the app rather than in
 * main.ts. This file never touches main.ts, and still gets them.
 */
async function bootstrap(): Promise<void> {
  // This process exists to transcribe, so the toggle cannot apply to it.
  process.env.RUN_WORKERS = "true";

  const app = await NestFactory.createApplicationContext(AppModule);
  const config = app.get<AppConfig>(appConfig.KEY);

  if (config.transcriber === "whisper-cpp") {
    await app.get(WhisperCppTranscriber).assertReady();
  }

  app.enableShutdownHooks();

  new Logger("Worker").log(
    `workers running - engine: ${config.transcriber}, ${config.workerConcurrency} chunks at a time`,
  );
}

void bootstrap();
