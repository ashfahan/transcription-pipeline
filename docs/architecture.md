# Architecture

## The pieces

Three layers, and each one only talks to the layer below it.

```mermaid
flowchart TD
    subgraph api["API - takes requests"]
        TC["TranscribeController<br/>upload"]
        JC["JobsController<br/>status, cancel"]
        HC["HealthController"]
    end

    subgraph pipeline["Pipeline - does the work"]
        US["UploadService<br/>save, check, queue"]
        IP["IngestProcessor<br/>step 1: convert and plan"]
        CP["ChunkProcessor<br/>step 2: transcribe a chunk"]
        FS["FinalizerService<br/>step 3: join it up"]
    end

    subgraph store["Store - keeps the data"]
        JS["JobStoreService"]
        CS["ChunkStoreService"]
    end

    subgraph audio["Audio - runs ffmpeg"]
        PS["ProbeService"]
        NS["NormalizerService"]
        CE["ChunkExtractorService"]
    end

    subgraph engine["Transcribe - the speech engine"]
        TR["Transcriber<br/>interface"]
        WC["WhisperCppTranscriber"]
        MT["MockTranscriber"]
    end

    Q(["Redis queues"])

    TC --> US
    JC --> JS
    JC --> CS
    US --> PS
    US --> JS
    US --> Q
    Q --> IP
    IP --> NS
    IP --> CE
    IP --> JS
    IP --> CS
    IP --> Q
    Q --> CP
    CP --> CE
    CP --> TR
    CP --> CS
    CP --> FS
    FS --> JS
    FS --> CS
    TR -.-> WC
    TR -.-> MT
```

The dotted lines are the important ones. Nothing calls `WhisperCppTranscriber` directly. Everything asks for `Transcriber` and gets whichever one the settings picked. That is why the tests can run this entire diagram with the fake engine.

## Which module depends on which

```mermaid
flowchart BT
    ConfigModule["ConfigModule<br/>settings, global"]
    RedisModule["RedisModule<br/>connection, global"]
    AudioModule["AudioModule"]
    TranscribeModule["TranscribeModule"]
    StoreModule["StoreModule"]
    JobsModule["JobsModule"]
    AppModule["AppModule"]

    AudioModule --> ConfigModule
    TranscribeModule --> ConfigModule
    TranscribeModule --> AudioModule
    StoreModule --> RedisModule
    JobsModule --> AudioModule
    JobsModule --> TranscribeModule
    JobsModule --> StoreModule
    AppModule --> JobsModule
    AppModule --> ConfigModule
    AppModule --> RedisModule
```

No cycles, and the arrows only point one way: things that do work depend on things that store data, never the reverse.

## What each folder is for

| Folder        | Contains                                                     | Knows about                    |
| ------------- | ------------------------------------------------------------ | ------------------------------ |
| `common/`     | Errors and the filter that turns them into responses          | Nothing app-specific           |
| `config/`     | The settings and the rules for them                           | Nothing                        |
| `redis/`      | The Redis connection                                          | Just the settings              |
| `audio/`      | Anything that runs ffmpeg                                     | Audio. Not jobs, not queues.   |
| `transcribe/` | The speech engine, behind one interface                       | Audio files in, segments out   |
| `jobs/api/`   | The routes                                                    | The pipeline                   |
| `jobs/pipeline/` | The three steps of doing the work                          | Audio, the engine, the store   |
| `jobs/store/` | Saving and loading                                            | Redis                          |

The rule is that `audio/` does not know what a job is, and `store/` does not know what audio is. That is what keeps each one testable on its own.

## The pure files

Four files hold real logic and depend on nothing. No ffmpeg, no Redis, no Nest. These are the ones with unit tests.

```mermaid
flowchart LR
    subgraph pure["Pure logic - no dependencies, unit tested"]
        CPL["chunk-planner.ts<br/>where to cut"]
        WAV["wav.ts<br/>how long is this file"]
        WJ["whisper-json.ts<br/>read whisper's output"]
        ST["stitcher.ts<br/>offsets and duplicates"]
    end

    subgraph wrappers["Thin wrappers around them"]
        NS2["NormalizerService"]
        CE2["ChunkExtractorService"]
        WT["WhisperCppTranscriber"]
        FS2["FinalizerService"]
    end

    NS2 --> CPL
    NS2 --> WAV
    CE2 --> CPL
    WT --> WJ
    FS2 --> ST
```

Splitting them out this way is what makes the tests easy. Testing "does it cut in the right place" needs no audio file, no Redis, and no mocking - just a list of silences and a number.

## How it runs

In this repo, one process does everything, because it is easier to demo.

```mermaid
flowchart LR
    subgraph one["pnpm start - one process"]
        API1["API"]
        W1["Workers"]
    end
    R1[("Redis")]
    API1 --> R1
    W1 --> R1
```

In production they would be separate, sharing one Redis. Transcribing is the slow, CPU-heavy part, so you add worker machines without touching the API.

```mermaid
flowchart LR
    LB["Load balancer"] --> API2["API"]
    LB --> API3["API"]
    API2 --> R2[("Redis")]
    API3 --> R2
    R2 --> W2["Worker"]
    R2 --> W3["Worker"]
    R2 --> W4["Worker"]
    W2 --> S3[("Object storage")]
    W3 --> S3
    W4 --> S3
    API2 --> S3
    API3 --> S3
```

The code already supports this, and it is not theoretical:

- `RUN_WORKERS=false pnpm start` is an API-only process. It accepts uploads and answers status, but never takes a job off the queue - the two worker classes are simply not registered.
- `pnpm run worker` is a process with no web server at all.

Nothing in the API knows how many workers exist. Start another worker and it begins taking chunks.
