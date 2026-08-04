# Flows

Every path through the system, start to finish.

## 1. Uploading a file

Nothing slow happens while the caller waits. The file is saved, checked, and put on the queue.

```mermaid
sequenceDiagram
    actor Client
    participant API as TranscribeController
    participant Upload as UploadService
    participant Disk as Storage
    participant Probe as ProbeService
    participant Store as JobStoreService
    participant Queue as Redis queue

    Client->>API: POST /v1/transcribe
    API->>Upload: accept(file)

    Upload->>Disk: write the bytes as they arrive
    Note over Upload,Disk: streamed, never held in memory

    Upload->>Probe: is this really audio?
    Probe-->>Upload: yes, 31.9 seconds

    Upload->>Store: create job, status "queued"
    Upload->>Queue: add ingest job
    Upload-->>API: job
    API-->>Client: 202 with the job id
```

If the file is not audio, it is deleted and the caller gets `415` straight away. Nothing reaches the queue.

```mermaid
sequenceDiagram
    actor Client
    participant Upload as UploadService
    participant Probe as ProbeService
    participant Disk as Storage

    Client->>Upload: POST /v1/transcribe
    Upload->>Disk: write the bytes
    Upload->>Probe: is this really audio?
    Probe-->>Upload: no
    Upload->>Disk: delete it
    Upload-->>Client: 415 UNSUPPORTED_AUDIO
```

## 2. Converting and splitting up

Step 1. One worker, one ffmpeg run, then one queue job per chunk.

```mermaid
sequenceDiagram
    participant Queue as Redis queue
    participant Ingest as IngestProcessor
    participant Norm as NormalizerService
    participant Extract as ChunkExtractorService
    participant Store as Stores

    Queue->>Ingest: ingest job
    Ingest->>Store: status becomes "processing"

    Ingest->>Norm: convert and analyse
    Note over Norm: one ffmpeg run does both:<br/>16 kHz mono WAV out,<br/>silences reported along the way
    Norm-->>Ingest: 31.9 seconds, 5 silences

    Ingest->>Extract: where should we cut?
    Note over Extract: cut in the middle of a silence.<br/>no silence in range? cut anyway<br/>and overlap the next chunk
    Extract-->>Ingest: 3 chunks

    Ingest->>Store: save the plan, set chunksTotal
    Ingest->>Queue: add 3 chunk jobs
```

## 3. Transcribing the chunks

Step 2. These run at the same time, on as many workers as you have.

```mermaid
sequenceDiagram
    participant Queue as Redis queue
    participant C1 as Worker A
    participant C2 as Worker B
    participant Engine as Transcriber
    participant Chunks as ChunkStoreService
    participant Final as FinalizerService

    par chunk 0 and chunk 1 at the same time
        Queue->>C1: chunk 0
        C1->>Engine: transcribe 0s to 11.2s
        Engine-->>C1: segments, clock starts at 0
        C1->>Chunks: save chunk 0
        Chunks-->>C1: 1 of 3 done
    and
        Queue->>C2: chunk 1
        C2->>Engine: transcribe 11.2s to 19.8s
        Engine-->>C2: segments, clock starts at 0 again
        C2->>Chunks: save chunk 1
        Chunks-->>C2: 2 of 3 done
    end

    Queue->>C1: chunk 2
    C1->>Engine: transcribe 19.8s to 31.9s
    C1->>Chunks: save chunk 2
    Chunks-->>C1: 3 of 3 done

    C1->>Final: that might have been the last one
```

Note that every chunk reports its timestamps starting at zero. Fixing that is the next step, and it is the thing most likely to go wrong.

## 4. Joining it back together

Step 3. Only one worker does this, even if several finish at the same moment.

```mermaid
sequenceDiagram
    participant C1 as Worker A
    participant C2 as Worker B
    participant Final as FinalizerService
    participant Chunks as ChunkStoreService
    participant Store as JobStoreService

    C1->>Final: finalizeIfComplete
    C2->>Final: finalizeIfComplete

    Final->>Chunks: is everything done?
    Chunks-->>Final: 3 of 3

    Final->>Chunks: claim the lock
    Chunks-->>Final: yes, you got it
    Note over C2,Final: worker B asks too and is told no,<br/>so it just stops

    Final->>Chunks: give me all the results
    Chunks-->>Final: one call, all 3

    Note over Final: add each chunk's offset to its timestamps<br/>drop the repeats where chunks overlapped<br/>join the text

    Final->>Chunks: save the transcript
    Final->>Store: status becomes "completed"
    Final->>Final: delete the converted audio
```

## 5. When something fails

Two kinds of failure, treated differently. Retrying a file that can never work just wastes money.

```mermaid
flowchart TD
    A["Chunk fails"] --> B{"Can this ever work?"}
    B -->|"whisper cannot read the file"| C["Fail the job now"]
    C --> D["Save the reason"]
    D --> E["Never retry"]
    B -->|"worker died, timeout, out of memory"| F{"Any tries left?"}
    F -->|"yes"| G["Wait, then try again"]
    G --> H["Pick up where it left off"]
    F -->|"no"| I["Fail the job"]
    I --> J["Save the reason"]
```

The "pick up where it left off" part matters more than it looks. Each chunk saves its own result as it finishes, so a retry only redoes the chunk that failed.

```mermaid
sequenceDiagram
    participant Queue as Redis queue
    participant Chunk as ChunkProcessor
    participant Chunks as ChunkStoreService

    Note over Queue,Chunks: a 200 chunk file died at chunk 180

    Queue->>Chunk: chunk 42 again
    Chunk->>Chunks: is 42 already done?
    Chunks-->>Chunk: yes
    Chunk->>Chunk: skip it

    Queue->>Chunk: chunk 180 again
    Chunk->>Chunks: is 180 already done?
    Chunks-->>Chunk: no
    Chunk->>Chunk: transcribe it
```

Without this, retrying a long file would start the whole thing again, and would probably fail again in the same place.

## 6. Cancelling

There is no way to stop a chunk mid-transcription, so cancelling is a flag the workers check between chunks.

```mermaid
sequenceDiagram
    actor Client
    participant API as JobsController
    participant Store as JobStoreService
    participant Chunk as ChunkProcessor

    Client->>API: DELETE /v1/jobs/abc
    API->>Store: status becomes "cancelled"
    API-->>Client: 200

    Note over Chunk: the chunk running right now finishes

    Chunk->>Store: get the job
    Store-->>Chunk: cancelled
    Chunk->>Chunk: stop, do nothing
```

Cancelling a job that already finished returns `409`. There is nothing to cancel.

## 7. The same upload sent twice

If a client retries because it did not see the response, it should not pay to transcribe the file twice.

```mermaid
sequenceDiagram
    actor Client
    participant Upload as UploadService
    participant Queue as Redis queue

    Client->>Upload: POST with Idempotency-Key "abc"
    Upload->>Queue: add job with id "ingest-abc"
    Upload-->>Client: 202
    Note over Client: response lost, client retries

    Client->>Upload: POST with Idempotency-Key "abc"
    Upload->>Queue: add job with id "ingest-abc"
    Note over Queue: already have that id, ignored
    Upload-->>Client: 202
```

Worth being precise about the limit: this works for as long as the queue remembers the job, not forever. A production version would store the key in the database.
