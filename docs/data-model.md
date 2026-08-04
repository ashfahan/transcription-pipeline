# Data model

## What a job goes through

```mermaid
stateDiagram-v2
    [*] --> queued: upload accepted
    queued --> processing: a worker picks it up
    queued --> cancelled: DELETE

    processing --> completed: every chunk done and joined
    processing --> failed: cannot read it, or out of retries
    processing --> cancelled: DELETE

    completed --> [*]
    failed --> [*]
    cancelled --> [*]

    note right of queued
        the file is saved and checked
        before it ever gets here
    end note

    note right of processing
        progress is counted from the saved
        results, not stored on the job
    end note
```

`completed` is final. Cancelling a finished job returns `409` rather than pretending it worked.

## What gets stored

```mermaid
erDiagram
    JOB ||--|| PLAN : "cut into"
    PLAN ||--o{ CHUNK_RESULT : "produces"
    CHUNK_RESULT }o--|| TRANSCRIPT : "joined into"

    JOB {
        string id
        string status
        string filename
        number durationSeconds
        number chunksTotal
        string sourceKey "internal, never sent out"
        object error "why it failed"
    }
    PLAN {
        number index
        number start "seconds"
        number end "seconds"
        boolean hardCut "cut through speech?"
    }
    CHUNK_RESULT {
        number start "clock starts at 0"
        number end
        string text
        number confidence
    }
    TRANSCRIPT {
        string text "everything joined up"
        array segments "timestamps fixed, repeats removed"
    }
```

`sourceKey` is the path the upload was saved to. It never leaves the server - see `job-response.ts`, which copies fields out one by one instead of returning the job as-is.

## The Redis keys

All of them live in `store/redis-keys.ts`, and all expire after 7 days.

| Key                    | Type   | Holds                                    | Written by     |
| ---------------------- | ------ | ---------------------------------------- | -------------- |
| `job:<id>`             | string | The job itself                           | Both stores    |
| `job:<id>:plan`        | string | Where to cut, worked out once            | Ingest step    |
| `job:<id>:chunks`      | hash   | One field per chunk, holding its segments | Chunk step     |
| `job:<id>:result`      | string | The finished transcript                  | Finalize step  |
| `job:<id>:finalizing`  | string | The lock, so only one worker joins it up | Finalize step  |

### Why the chunk results are one hash

This is worth understanding, because the obvious version has a bug in it.

The obvious version is one key per chunk plus a counter for how many are done:

```mermaid
flowchart TD
    A["Worker finishes chunk 7"] --> B["Is chunk 7 already saved?"]
    B -->|"no"| C["Save it"]
    C --> D["Add 1 to the counter"]

    E["Another worker retries chunk 7<br/>at the same moment"] --> F["Is chunk 7 already saved?"]
    F -->|"no, not yet"| G["Save it"]
    G --> H["Add 1 to the counter"]

    D --> I["Counter says 8"]
    H --> I
    I --> J["But only 7 chunks exist.<br/>The job finishes with one missing."]
```

Using one hash removes the problem instead of guarding against it:

```mermaid
flowchart TD
    A2["Worker finishes chunk 7"] --> B2["Set field 7 in the hash"]
    E2["Another worker retries chunk 7"] --> F2["Set field 7 in the hash"]
    B2 --> G2["How many are done? Ask the hash its size."]
    F2 --> G2
    G2 --> H2["7. Writing the same field twice<br/>does not change the size."]
```

There is no counter to get out of step, because the count comes from the results themselves. That also means running the same chunk twice is safe with no locking at all.

## Timestamps, and the mistake to avoid

Each chunk is transcribed as its own little audio file, so each one reports times starting at zero.

```mermaid
flowchart TD
    subgraph original["The original file"]
        O["0s ................ 11.2s ........ 19.8s ....... 31.9s"]
    end

    subgraph chunks["What the model sees"]
        C0["chunk 0<br/>0s to 11.2s"]
        C1["chunk 1<br/>reports 0s to 8.6s"]
        C2["chunk 2<br/>reports 0s to 12.1s"]
    end

    subgraph fixed["After adding the offsets"]
        F0["0s to 11.2s"]
        F1["11.2s to 19.8s"]
        F2["19.8s to 31.9s"]
    end

    C0 --> F0
    C1 -->|"add 11.2"| F1
    C2 -->|"add 19.8"| F2
```

Forget the offsets and the transcript still reads perfectly, while every timestamp in it is wrong. Nothing crashes and no test that only checks the text would catch it. That is why `stitcher.ts` is a plain file with tests around it.

## Removing the repeats

When there was no silence to cut on, chunks overlap on purpose so no words fall through the gap. The overlap then gets transcribed twice.

```mermaid
flowchart LR
    subgraph before["Two chunks, overlapping"]
        A["chunk 0<br/>...and then we<br/>decided to"]
        B["chunk 1<br/>decided to<br/>ship it"]
    end
    subgraph after["After joining"]
        C["...and then we decided to ship it"]
    end
    before --> after
```

Spotting a repeat needs the time **and** the text to match:

- time alone is not enough, because the model rarely picks the same boundaries twice
- text alone is not enough either, because someone genuinely saying the same thing later in the recording is not a repeat
