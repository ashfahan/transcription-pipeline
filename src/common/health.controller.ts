import { Controller, Get, Inject, VERSION_NEUTRAL } from "@nestjs/common";
import { appConfig, type AppConfig } from "../config/configuration";

// Version-neutral on purpose: the API is versioned under /v1, but a liveness
// probe that moves when the API version moves is a liveness probe that silently
// starts failing on deploy.
@Controller({ version: VERSION_NEUTRAL })
export class HealthController {
  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  @Get("healthz")
  health() {
    return { ok: true, transcriber: this.config.transcriber };
  }
}
