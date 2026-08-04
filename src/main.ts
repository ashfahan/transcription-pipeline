import "reflect-metadata";
import multipart from "@fastify/multipart";
import { Logger, VersioningType } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module";
import { appConfig, type AppConfig } from "./config/configuration";
import { WhisperCppTranscriber } from "./transcribe/whisper-cpp.transcriber";

/**
 * Starts the app.
 *
 * Fastify is still the web server here. Nest just runs on top of it, so this is
 * the same HTTP server a plain Fastify app would have.
 *
 * The API and the workers run in one process because it is easier to demo. In
 * production they would be two separate deployments sharing one Redis, so you
 * can add transcription capacity without touching the API.
 *
 * There is no dotenv call here on purpose. The settings are loaded and checked
 * inside the app itself, so every way of starting it gets them - this file, a
 * workers-only process, and the tests.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ bodyLimit: 1024 * 1024 }),
  );

  const config = app.get<AppConfig>(appConfig.KEY);

  // Added straight onto Fastify. This is what lets us write the upload to disk
  // as it arrives instead of holding it in memory. The size limit here is a
  // backstop; a reverse proxy would normally stop huge uploads first.
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1 } });

  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.enableShutdownHooks();

  // Check the model exists now, rather than failing on the first chunk of a
  // job the caller already thinks is running.
  if (config.transcriber === "whisper-cpp") {
    await app.get(WhisperCppTranscriber).assertReady();
  }

  await app.listen({ port: config.port, host: config.host });

  new Logger("Bootstrap").log(
    `listening on ${config.host}:${config.port} ` +
      `(transcriber=${config.transcriber}, concurrency=${config.workerConcurrency})`,
  );
}

void bootstrap();
