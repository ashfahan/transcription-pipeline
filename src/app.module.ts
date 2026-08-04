import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import IORedis from "ioredis";
import { AudioModule } from "./audio/audio.module";
import { DomainExceptionFilter } from "./common/domain-exception.filter";
import { HealthController } from "./common/health.controller";
import { appConfig, type AppConfig } from "./config/configuration";
import { AppConfigModule } from "./config/config.module";
import { JobsModule } from "./jobs/jobs.module";
import { RedisModule } from "./redis/redis.module";
import { TranscribeModule } from "./transcribe/transcribe.module";

@Module({
  imports: [
    AppConfigModule,
    RedisModule,
    BullModule.forRootAsync({
      inject: [appConfig.KEY],
      useFactory: (config: AppConfig) => ({
        // A dedicated connection: BullMQ blocks on reads and needs
        // maxRetriesPerRequest: null, which is a bad default on the request path.
        connection: new IORedis(config.redisUrl, { maxRetriesPerRequest: null }),
      }),
    }),
    AudioModule,
    TranscribeModule,
    JobsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: DomainExceptionFilter }],
})
export class AppModule {}
