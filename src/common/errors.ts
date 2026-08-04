/**
 * Every error the API can return, in one place.
 *
 * Each one knows its own HTTP status and its own short code. That means there
 * is no lookup table anywhere, and no status codes sitting in the controllers.
 *
 * Whoever uses this API should check the code, not the message. Messages change
 * when you upgrade ffmpeg.
 */
export abstract class DomainError extends Error {
  abstract readonly status: number;
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

/** No multipart file field in the request. */
export class NoFileError extends DomainError {
  readonly status = 400;
  readonly code = "NO_FILE";

  constructor() {
    super("expected a multipart file field");
  }
}

/** The upload exceeded the configured limit and was discarded mid-stream. */
export class FileTooLargeError extends DomainError {
  readonly status = 413;
  readonly code = "FILE_TOO_LARGE";
}

/** The bytes are not audio we can decode. Rejected at the edge, never queued. */
export class UnsupportedAudioError extends DomainError {
  readonly status = 415;
  readonly code = "UNSUPPORTED_AUDIO";
}

export class JobNotFoundError extends DomainError {
  readonly status = 404;
  readonly code = "NOT_FOUND";

  constructor() {
    super("no such job");
  }
}

export class JobAlreadyCompletedError extends DomainError {
  readonly status = 409;
  readonly code = "ALREADY_COMPLETED";

  constructor() {
    super("job has already finished");
  }
}
