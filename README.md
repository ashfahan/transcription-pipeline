# Transcription Pipeline

Send it an audio file. Get back the text, plus a timestamp for every segment.

Built with **NestJS on Fastify**, BullMQ for the job queue, ffmpeg for audio, and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) for speech-to-text. Node 22 and TypeScript.

This was built for the Volga Partners assessment. The brief said they care about engineering decisions, not model accuracy. So most of this README explains why things are the way they are.

For diagrams of how the pieces fit together, see [docs/](docs/): [architecture](docs/architecture.md), [flows](docs/flows.md), and [data model](docs/data-model.md).

---

## Quick start

You need Node 20+, [pnpm](https://pnpm.io), `ffmpeg`, and Redis.

```bash
brew install ffmpeg redis whisper-cpp     # macOS
brew services start redis                 # or: docker compose up -d redis

pnpm install
pnpm run model                            # downloads the whisper model (~148 MB)
pnpm run samples                          # makes some test audio files
cp .env.example .env

pnpm start                                # runs the API and the workers together
```

You can also run them separately, which is how it would be deployed:

```bash
RUN_WORKERS=false pnpm start   # the API. accepts uploads, transcribes nothing
pnpm run worker                # transcribing. run as many of these as you like
```

Now send it a file:

```bash
# Upload. You get a job id back straight away.
curl -X POST -F "file=@samples/long.wav" http://localhost:3000/v1/transcribe

# Check on it. Shows progress, then the transcript.
curl http://localhost:3000/v1/jobs/<jobId>
```

Here is real output from `samples/long.wav`:

```json
{
  "status": "completed",
  "durationSeconds": 31.866,
  "progress": { "chunksDone": 3, "chunksTotal": 3, "ratio": 1 },
  "text": "This is a longer test clip for the transcription pipeline. It is deliberately long enough to be split into several chunks. ...",
  "segments": [
    { "start": 0, "end": 3.32, "text": "This is a longer test clip for the transcription pipeline.", "confidence": 0.9798 },
    { "start": 3.32, "end": 6.68, "text": "It is deliberately long enough to be split into several chunks.", "confidence": 0.9882 },
    { "start": 11.241, "end": 19.741, "text": "Each chunk is transcribed on its own worker, and the time stamps are shifted back into the timeline of the original file before the segments are stitched together.", "confidence": 0.9374 }
  ]
}
```

Look at the segment starting at 11.241 seconds. That one came from the second chunk. The second chunk thought it started at zero, because it is its own little audio file. We add the offset back so the timestamps match the original.

**Why pnpm?** Mostly the disk and install speed, but it also caught a real bug here. pnpm does not flatten `node_modules`, so importing a package you never declared fails instead of quietly working. Two files imported `fastify` for its types while relying on it being pulled in by `@nestjs/platform-fastify` - which npm allowed and pnpm refused. It is now a declared dependency.

**The sample files.** `pnpm run samples` builds them locally, so the repo carries no recordings it did not make itself. `samples/` holds the normal ones: the same clip as wav, mp3 and m4a, plus a longer one with real pauses so it gets split. `samples/edge/` holds the awkward ones - an empty file, random bytes named `.wav`, a video with no sound (all three rejected with `415`), a 0.3s clip, five seconds of silence, a stereo 48 kHz file, and a video whose audio has to be pulled out.

**Do not want to download a model?** Set `TRANSCRIBER=mock`. The whole pipeline runs, it just returns fake text. The tests use this.

**Not on a Mac?** `ffmpeg` and `redis` are in every package manager. For whisper.cpp on Linux, build it from source and point `WHISPER_BIN` at the `whisper-cli` binary you get.

---

## Tests

```bash
pnpm test           # all of them
pnpm run test:unit  # just the logic, needs nothing running
pnpm run test:e2e   # the real API and queue, with the fake model
```

**Unit tests** cover the four files that hold real logic:

- the chunk planner (does it cut in the right places, does it cover the whole file, does it always finish)
- the stitcher (are offsets added, are duplicates removed, are real repeats kept)
- the WAV header reader (does it find the audio when there is extra metadata in the way)
- the whisper output parser (milliseconds to seconds, empty segments dropped, confidence numbers)

**End-to-end tests** start the real app and talk to it over HTTP. They upload a file, wait for it to finish, and check the timestamps keep going up across chunk boundaries. They check the error cases too. Only the speech model is faked. You need Redis and ffmpeg running.

That is the point of putting the model behind an interface. Almost every bug in a system like this is in the plumbing around the model, not in the model. So we test all the plumbing without needing 148 MB of weights.

**The tests found two real bugs while I was building this:**

1. `/healthz` quietly moved to `/v1/healthz` when I turned on URL versioning. A health check that moves when you deploy is a health check that starts failing when you deploy.
2. The storage folders were created in the startup file. So anything that started the app a different way, like the test setup, crashed on the first upload.

---

## The API

| Method | Path             | What it does                                              |
| ------ | ---------------- | --------------------------------------------------------- |
| POST   | `/v1/transcribe` | Upload a file. Returns a job id. Takes `Idempotency-Key`.  |
| GET    | `/v1/jobs/:id`   | Status, progress, and the transcript when it is ready.     |
| DELETE | `/v1/jobs/:id`   | Cancel it.                                                 |
| GET    | `/healthz`       | Is the app alive.                                          |

All errors look the same, and each has a code you can check for in your own code:

```json
{ "error": { "code": "UNSUPPORTED_AUDIO", "message": "could not decode the audio: Invalid data found when processing input" } }
```

Check the `code`, not the message. Messages change when you upgrade ffmpeg.

The codes are `NO_FILE` (400), `FILE_TOO_LARGE` (413), `UNSUPPORTED_AUDIO` (415), `NOT_FOUND` (404), and `ALREADY_COMPLETED` (409).

---

## How it works

```
POST /v1/transcribe
  |
  |-- write the upload to storage as it arrives (never hold it in memory)
  |-- check the file is really audio; reject it here if not
  |-- create a job, put it on the queue, return the job id
  |
[IngestProcessor]
  |-- convert to 16 kHz mono WAV        (one format for everything after this)
  |-- find the silences, plan the cuts  (cut on silence, not on a timer)
  |-- add one queue job per chunk
  |
[ChunkProcessor]  (several running at once)
  |-- cut out the chunk, transcribe it
  |-- save the result
  |
  \-- whoever finishes last:
        add each chunk's offset to its timestamps,
        remove duplicates, join it all up, mark the job done
```

---

## Why it is built this way

### NestJS on Fastify

Fastify is still the web server. `@nestjs/platform-fastify` runs Fastify underneath, and the file upload is handled by Fastify directly. Nest adds module structure and dependency injection on top.

The main thing that buys us is the speech engine. It gets picked once, when the app wires itself up, and the code that uses it never knows which one it got. That is why the tests can run the whole pipeline with a fake model by changing one environment variable.

It helps in two smaller ways too. Every error knows its own status code and one small file turns errors into responses, so the controllers have no try/catch in them at all. And the storage folders are created when the module starts, so it does not matter how the app was launched.

The cost is honest: more files than a plain Fastify app would need.

### Node and TypeScript, not Python

Python has better speech-to-text libraries. `faster-whisper` is more mature than anything on the Node side. If this service did nothing but transcribe, Python would be the obvious choice.

I picked Node anyway, for two reasons. It is what I work in every day, so the code is natural rather than translated. And in a real product, transcription is one feature among many, so staying in one language means one deployment story and one set of things to know at 3am.

That trade-off is real, so I did not hide it. The engine sits behind a small interface:

```ts
export interface Transcriber {
  readonly name: string;
  transcribe(wavPath: string): Promise<Segment[]>;
}
```

whisper.cpp is one version of this. The fake one used in tests is another. A paid API like Deepgram would be a third. A small Python service reading from the same queue would be a fourth, and nothing else in the app would change. The engine is a setting, not a decision I am stuck with.

### whisper.cpp, running locally, in its own process

Running the model myself instead of calling an API means no GPU needed, no per-minute bill, it works offline, and the audio never leaves the machine. That last one is a nice-to-have until the audio is medical or customer data, and then it is a requirement.

Running it as a separate process is on purpose. A bad file kills that small process instead of the API, and the operating system cleans up the memory. The heavy work also never blocks Node, so the API stays responsive while the CPU is busy.

whisper does not give a confidence score per segment, but it does give one per word. So each segment carries the average of its words. That lets whoever uses the transcript ignore the weak parts instead of trusting everything equally.

### Convert every file to one format, right at the start

mp3, m4a, flac, ogg, opus, webm, the audio inside an mp4 - all of it becomes **16 kHz mono WAV** before anything else happens. That is the format whisper wants anyway. It also means no other part of the code has to know that different formats exist.

Two details in that conversion quietly matter. Resampling, because audio that is not 16 kHz gets mangled otherwise. And mixing stereo down to mono properly, instead of taking the left channel and throwing away the other person in the conversation.

To work out what a file actually is, I ask ffmpeg to look at the bytes. File extensions lie, and the file type the browser sends lies more often. There is an mp3 and an m4a in `samples/` so this path gets exercised.

### Cut on silence, not on a timer

A long file cannot go through in one piece. Memory grows with the length, one failure loses everything, and there is no way to show progress.

The obvious way to split it is every 30 seconds. That cuts words in half, and then the model mishears both halves. So instead I look for silences and cut in the middle of one.

Sometimes someone talks for a long time with no pause. Then I cut anyway, and start the next chunk about 1.5 seconds earlier so no words fall through the gap. That creates a repeated bit, which gets removed later. When the cut lands in a silence there is no overlap, because nothing was lost.

Finding silences uses ffmpeg, which needs no extra downloads and works fine on clear audio. A proper AI voice detector (Silero) handles noisy audio better and would slot into the same place if it were needed.

### Known limitation: whisper invents text for silence

Feed it five seconds of nothing and it returns "You". Feed it a pure tone and it returns "(phone ringing)". This is whisper's behaviour, not a bug in the pipeline, and any transcription service built on it inherits the problem.

The per-segment confidence is what makes it manageable, which is the point of carrying it:

| Input             | Text              | Confidence |
| ----------------- | ----------------- | ---------- |
| 5s of silence     | "You"             | 0.10       |
| a pure tone       | "(phone ringing)" | 0.55       |
| actual speech     | the real words    | 0.97       |

The gap is wide and consistent, so a caller can drop anything below a threshold. I did not add that threshold here, because the right cut-off depends on what the transcript is for - a caption track and a compliance record want very different answers. Returning the number and letting the caller decide is the honest version. `samples/edge/silence.wav` reproduces it.

### Progress is counted, never stored

`chunksDone` is not a field on the job. It is counted from the saved results when someone asks for status.

The version where each worker wrote its own progress onto the job looked fine and had two problems. Writing meant read-modify-write on the whole job record, so two workers finishing at the same moment could lose each other's update - and worse, a worker could overwrite a `cancelled` status that arrived between its read and its write, so a cancelled job would carry on transcribing. It was also a Redis round trip per chunk that bought nothing.

Counting instead of storing removes the write, removes the race, and cannot disagree with reality. Same reasoning as the results hash: derive it, do not maintain it.

### Timestamps are the part that actually breaks

Every chunk starts its own clock at zero. If you forget to add the offset back, the transcript reads perfectly and every single timestamp is wrong. That is the worst kind of bug, because nothing crashes and nothing looks broken.

So that logic lives on its own in one small file, with tests around it. Removing duplicates from an overlap needs the time and the text to match. Time alone is not enough, because the model rarely picks the same boundaries twice. Text alone is not enough either, because someone genuinely saying the same thing later is not a duplicate.

### Two queues, one job per chunk

The first queue converts the file and plans the cuts. The second transcribes one chunk. Splitting them gets three things at once:

- **Speed.** A two hour file spreads across every worker instead of being one long job.
- **Cheap retries.** A failure costs one 30 second chunk, not the whole file.
- **Real progress.** "4 of 12 chunks done" is a number you can show someone.

### The limit is CPU cores, not connections

Uploads are just files being written, so the API can take plenty at once. The slow part is transcription, and that sits on the queue, not in the request.

So the number that matters is how many workers you run, not how many people are uploading. whisper uses the CPU heavily, so workers are set to match the number of cores. Ten uploads at once means ten queued jobs and a longer wait, not ten processes fighting over the same cores and all crawling.

To handle more, add another worker machine pointing at the same Redis. The API does not change.

### Retry the failures worth retrying

Retrying a file that can never work just wastes money. So there are two kinds of failure:

- **Might work next time** (worker died, storage timed out, out of memory): retry three times with increasing delays, then save the reason on the job, so support can answer "why did this file fail" without digging through logs.
- **Will never work** (whisper cannot read this file at all): fail it once, save the reason, never retry.

Retries are only safe because doing the same work twice is harmless. Each chunk's result is saved under its own chunk number, so re-running a chunk overwrites its own result and touches nothing else. Queue job ids are predictable, so the same chunk cannot get queued twice.

Saving each chunk as it finishes is what makes long files survivable. If a two hour file dies on chunk 180 of 200, the retry picks up at 180. Without that, retrying a long file is almost pointless.

This is tested by actually killing a worker rather than by assuming. With `SIGKILL` partway through a 28 chunk file, the 8 finished chunks stayed saved, and a replacement worker finished the job and produced a correct transcript. Recovery took about a minute, most of which is the queue waiting to declare the dead worker's in-flight chunks abandoned.

When a chunk finishes, the worker checks whether it was the last one. If it was, it takes a lock before joining everything together, so two workers finishing at the same moment cannot both do it.

The same idea covers the `Idempotency-Key` header. The key becomes the queue job id, so if a client sends the same upload twice you do not pay to transcribe it twice. Worth being precise: this lasts as long as the queue remembers the job, not forever. A production version would store it in the database.

### Three things that were being done twice

Each of these was real waste on every single job:

**One ffmpeg run instead of two.** Converting the file and finding the silences used to be two separate runs, each reading the whole file. Finding silences is just a filter, so it can happen during the conversion. Same result, half the work.

**Reading the length from the WAV header instead of asking ffmpeg again.** We wrote that file ourselves, so we know exactly how it is laid out. The length is the size of the audio divided by the bytes per second. It reads through the header properly rather than assuming a fixed size, because ffmpeg sometimes writes extra metadata first, and assuming would give a wrong answer with no error at all. There is a test for exactly that case.

**One Redis hash instead of a key per chunk plus a counter.** Chunk results used to be separate keys, with a counter for how many were done. That was five round trips per chunk, and it had a bug: two retries of the same chunk could both see "not done" and both add one, so the job would finish while chunks were still missing.

Now all the results are fields in one hash. "How many are done" is simply the size of that hash. There is no counter to get out of sync, because the count comes from the results themselves. A retry overwrites its own field and the size does not change.

---

## What is simplified here, and what production would need

Better to say this out loud than let someone find it:

| This repo                          | Production                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audio saved to local disk           | S3 or similar. Upload and download links that skip the API. Move old audio to cheap storage, then delete it. Raw audio is the biggest bill.                       |
| Job data in Redis                   | Postgres. A jobs table, with segments stored as JSON, since the segment shape keeps growing. All the database code already lives in two files.                    |
| No login                            | API keys, rate limits per key, and a cap on uploads in flight so one client cannot fill the disk.                                                                 |
| You have to keep asking for status  | Send a signed webhook when it finishes. Keep polling as the simple fallback.                                                                                      |
| Basic logging, no metrics           | Structured logs, a queue of failed jobs somebody actually looks at, and alerts on the failure rate rather than on single failures.                                |
| No API docs                         | Add `@nestjs/swagger`, so clients can be generated instead of hand written.                                                                                       |
| Nothing encrypted                   | Encrypt stored files, no public buckets. If this ever touches medical or customer data, how long you keep it stops being a cost question and becomes a legal one. |

---

## Where everything is

One job per file. The logic worth testing is kept away from anything that touches ffmpeg or Redis, which is what makes the tests easy to write.

```
src/
  main.ts                          starts the API
  worker.ts                        starts the workers on their own
  app.module.ts                    wires the modules together
  common/
    errors.ts                      every error, each with its own status code
    domain-exception.filter.ts     turns those errors into responses
    health.controller.ts           /healthz
  config/
    configuration.ts               the settings, with types
    env.validation.ts              the rules and defaults for every setting
    config.module.ts               loads and checks .env at startup
  redis/redis.module.ts            the Redis connection
  audio/                           anything that runs ffmpeg
    probe.service.ts               is this file really audio
    normalizer.service.ts          convert to 16 kHz mono + find silences
    chunk-extractor.service.ts     cut a chunk out
    chunk-planner.ts               PLAIN LOGIC: where to cut           (tested)
    wav.ts                         PLAIN LOGIC: how long is this file  (tested)
  transcribe/                      the speech engine, behind one interface
    transcriber.ts                 the interface
    whisper-cpp.transcriber.ts     the real one
    whisper-json.ts                PLAIN LOGIC: read whisper's output  (tested)
    mock.transcriber.ts            the fake one, used by tests
  jobs/
    job-paths.service.ts           where a job's files live
    api/
      transcribe.controller.ts     upload
      jobs.controller.ts           status and cancel
      job-response.ts              what the API sends back for a job
    pipeline/
      upload.service.ts            save the upload, check it, queue it
      ingest.processor.ts          step 1: convert, plan, split up
      chunk.processor.ts           step 2: transcribe one chunk
      finalizer.service.ts         step 3: join it all together
      stitcher.ts                  PLAIN LOGIC: offsets + duplicates   (tested)
      terminal-failure.ts          what to do when retries run out
    store/
      job-store.service.ts         the job itself
      chunk-store.service.ts       the plan, the chunk results, the transcript
      redis-keys.ts                the key names, in one place
    queues.ts                      queue names and retry settings
test/
  unit/                            the plain logic files
  e2e/                             the whole thing over HTTP
scripts/
  fetch-model.sh                   download a whisper model
  make-samples.sh                  create test audio
docs/
  architecture.md                  the pieces, and what depends on what
  flows.md                         step by step, every path through the system
  data-model.md                    what gets stored, and the job's states
```

No file is longer than about 130 lines.

`pnpm start` runs the API and the workers together because it is easier to demo.

For a real deployment they split: `RUN_WORKERS=false pnpm start` is an API that accepts uploads and answers status but transcribes nothing, and `pnpm run worker` is a process that only transcribes. They share one Redis and nothing else coordinates them - start another worker and it begins taking chunks off the queue.

---

## Settings

`@nestjs/config` loads `.env` and checks it at startup. If something is wrong the app refuses to start and tells you which variables, all of them at once:

```
Error: Config validation error: "PORT" must be a number. "TRANSCRIBER" must be one of
[whisper-cpp, mock]. "CHUNK_OVERLAP_SECONDS" must be less than ref:MAX_CHUNK_SECONDS
```

That last rule is a real one, not decoration. If the overlap were longer than the chunk, every chunk would start before the previous one did and the planner would loop forever.

The defaults live in the rules file, so the app runs fine with no `.env` at all. `.env.example` is there to show you what exists.

There is no `dotenv` call in the startup file, on purpose. Loading the settings inside the app itself means every way of starting it gets them, including the tests and a worker-only process.

The settings worth knowing about:

| Setting                 | Default                     | What it does                                           |
| ----------------------- | --------------------------- | ------------------------------------------------------ |
| `TRANSCRIBER`           | `whisper-cpp`               | Set to `mock` to run without downloading a model.       |
| `WHISPER_MODEL`         | `./models/ggml-base.en.bin` | `tiny.en` is ~3x faster. `small.en` is more accurate.   |
| `MAX_CHUNK_SECONDS`     | `30`                        | The longest a chunk can be. Real cuts land on silences. |
| `CHUNK_OVERLAP_SECONDS` | `1.5`                       | Only used when we had to cut in the middle of speech.   |
| `SILENCE_NOISE_DB`      | `-35`                       | Move towards `-25` for noisy recordings.                |
| `WORKER_CONCURRENCY`    | `2`                         | Set this to your number of CPU cores.                   |
| `RUN_WORKERS`           | `true`                      | `false` serves the API and does no transcribing.        |
| `MAX_UPLOAD_BYTES`      | `500 MB`                    | Biggest file accepted.                                  |

---

Ashfahan Khan - [ashfahan.com](https://ashfahan.com)
