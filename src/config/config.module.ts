import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { appConfig } from "./configuration";
import { envValidationSchema } from "./env.validation";

/**
 * The standard Nest way to handle settings. It loads .env, checks it against
 * the rules, and hands back one settings object with types on it.
 *
 * It is global so any part of the app can use the settings without importing
 * this again. More importantly, loading them here rather than in the startup
 * file means every way of starting the app gets them - including the tests and
 * a workers-only process, which would otherwise quietly run on defaults.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [appConfig],
      validationSchema: envValidationSchema,
      validationOptions: {
        // Report every bad variable at once rather than one per restart.
        abortEarly: false,
      },
      // .env.test first so a test run cannot pick up a developer's local .env.
      envFilePath: [`.env.${process.env.NODE_ENV ?? "development"}`, ".env"],
    }),
  ],
})
export class AppConfigModule {}
