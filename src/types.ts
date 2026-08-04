export type JobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled";

export interface Segment {
  /** Seconds from the start of the ORIGINAL file, not the chunk. */
  start: number;
  end: number;
  text: string;
  /** Mean per-token probability from whisper. Lets consumers drop weak output. */
  confidence: number | null;
}

export interface ChunkPlanEntry {
  index: number;
  /** Seconds into the normalized audio. */
  start: number;
  end: number;
  /** True when we ran out of silence and had to cut mid-speech, so this chunk overlaps the previous one. */
  hardCut: boolean;
}

export interface Job {
  id: string;
  status: JobStatus;
  filename: string;
  mimeType: string;
  bytes: number;
  /** Storage key for the original upload. Local path here, an object key in production. */
  sourceKey: string;
  durationSeconds: number | null;
  chunksTotal: number;
  createdAt: string;
  updatedAt: string;
  error: { code: string; message: string; permanent: boolean } | null;
}

export interface TranscriptResult {
  text: string;
  segments: Segment[];
}
