import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import IORedis from "ioredis";
import { appConfig, type AppConfig } from "../config/configuration";

export const REDIS = Symbol("REDIS");

/**
 * One shared Redis connection for reading and writing job data.
 *
 * The queue gets its own separate connection, because it needs settings that
 * would be a bad idea for the connection serving web requests.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [appConfig.KEY],
      useFactory: (config: AppConfig) => new IORedis(config.redisUrl, { maxRetriesPerRequest: null }),
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: IORedis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
