import { Module } from "@nestjs/common";
import { AudioModule } from "../audio/audio.module";
import { appConfig, type AppConfig } from "../config/configuration";
import { MockTranscriber } from "./mock.transcriber";
import { TRANSCRIBER, type Transcriber } from "./transcriber";
import { WhisperCppTranscriber } from "./whisper-cpp.transcriber";

/**
 * Picks the speech engine, once, when the app starts up. Everything else asks
 * for TRANSCRIBER and never finds out which one it got.
 */
@Module({
  imports: [AudioModule],
  providers: [
    WhisperCppTranscriber,
    MockTranscriber,
    {
      provide: TRANSCRIBER,
      inject: [appConfig.KEY, WhisperCppTranscriber, MockTranscriber],
      useFactory: (config: AppConfig, whisper: WhisperCppTranscriber, mock: MockTranscriber): Transcriber =>
        config.transcriber === "mock" ? mock : whisper,
    },
  ],
  exports: [TRANSCRIBER, WhisperCppTranscriber],
})
export class TranscribeModule {}
