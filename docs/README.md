# Docs

The main [README](../README.md) covers what this is, how to run it, and **why** each decision was made.

These pages cover **how it is put together**:

| Page                                | What it answers                                                             |
| ----------------------------------- | --------------------------------------------------------------------------- |
| [architecture.md](architecture.md)  | What the pieces are, which depends on which, and how it would be deployed.   |
| [flows.md](flows.md)                | What actually happens, step by step, for every path through the system.      |
| [data-model.md](data-model.md)      | What gets stored, where, and the states a job moves through.                 |

## The short version

Audio comes in over HTTP. It gets written straight to storage, checked, and put on a queue.

A worker converts it to one standard format and works out where to cut it, cutting on silences so words do not get split in half. Each chunk becomes its own queue job, so several run at once.

Each chunk gets transcribed on its own, which means its timestamps start at zero. Whoever finishes the last chunk adds the offsets back, removes the bits that got transcribed twice where chunks overlap, and saves the finished transcript.

```mermaid
flowchart LR
    A["Audio file"] --> B["API"]
    B --> C["Queue"]
    C --> D["Convert and plan cuts"]
    D --> E["Chunk 1"]
    D --> F["Chunk 2"]
    D --> G["Chunk N"]
    E --> H["Join back together"]
    F --> H
    G --> H
    H --> I["Transcript with timestamps"]
```
