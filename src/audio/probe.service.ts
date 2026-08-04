import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Injectable } from "@nestjs/common";
import { UnsupportedAudioError } from "../common/errors";

const run = promisify(execFile);

export interface ProbeResult {
  durationSeconds: number;
  codec: string;
  sampleRate: number;
  channels: number;
  formatName: string;
}

/**
 * Checks that an uploaded file really is audio, by looking at the bytes.
 *
 * File extensions lie, and the file type the browser sends lies more often.
 * Checking here means a bad file fails straight away, instead of failing inside
 * a worker twenty minutes later.
 */
@Injectable()
export class ProbeService {
  async probe(filePath: string): Promise<ProbeResult> {
    const audioStream = await this.readFirstAudioStream(filePath);

    const durationSeconds = Number(audioStream.duration ?? audioStream.formatDuration);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new UnsupportedAudioError("audio stream has no usable duration");
    }

    return {
      durationSeconds,
      codec: audioStream.codec_name ?? "unknown",
      sampleRate: Number(audioStream.sample_rate ?? 0),
      channels: audioStream.channels ?? 0,
      formatName: audioStream.formatName ?? "unknown",
    };
  }

  private async readFirstAudioStream(filePath: string): Promise<AudioStream> {
    let stdout: string;

    try {
      ({ stdout } = await run("ffprobe", [
        "-v", "error",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        "-select_streams", "a:0",
        filePath,
      ]));
    } catch (err) {
      throw new UnsupportedAudioError(`could not decode the audio: ${whatFfprobeSaid(err)}`);
    }

    const parsed = JSON.parse(stdout) as ProbeJson;
    const stream = parsed.streams?.[0];
    if (!stream) throw new UnsupportedAudioError("no audio stream found in the file");

    return { ...stream, formatDuration: parsed.format?.duration, formatName: parsed.format?.format_name };
  }
}

interface ProbeJson {
  streams?: Array<{ codec_name?: string; sample_rate?: string; channels?: number; duration?: string }>;
  format?: { duration?: string; format_name?: string };
}

type AudioStream = NonNullable<ProbeJson["streams"]>[number] & {
  formatDuration?: string;
  formatName?: string;
};

/**
 * Just the complaint, not the whole command line. The raw error includes the
 * file path, which we do not want to send back to the caller.
 */
function whatFfprobeSaid(err: unknown): string {
  const lines = ((err as { stderr?: string }).stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\/\S+:\s*/, ""));

  return lines[lines.length - 1] ?? "unrecognized audio format";
}
