---
description: "Host plugin that copies message ratings and Session-level feedback, with the exchange each one describes, into one append-only JSONL ledger a deployment reads without starting the backend."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-feedback-ledger

English | [中文](README.zh.md)

Records every message rating (`feedback/message-put`, `feedback/message-delete`) and every Session-level remark (`feedback/record`) in a local JSONL file, together with the human prompt, assistant response, model, and tool names of the exchange it describes. The Baoluo Gateway reads the file across tenants for its management API; nothing is sent off the machine.

## Summary

Feedback stays authoritative in each Session log. This plugin keeps a denormalized copy beside the tenant's other storages so a reader needs neither the Session format nor a running backend. Live Sessions are flushed and read back from storage; cold edits use the log prefix carried by `feedback/committed`; the first start of a ledger imports the feedback already present in every stored Session.

## Table of Contents

- [Composition](#composition)
- [Ledger Format](#ledger-format)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="composition"></a>
## Composition

Mount the plugin beside the Session store and a Session persistence backend; it injects `sessions` and `sessionPersistence`. The ratings and remarks themselves come from [message-feedback](../../feedback/message-feedback/README.md) and [command-feedback](../../feedback/command-feedback/README.md).

| Key | Default | Meaning |
|---|---|---|
| `path` | `<DSH home>/storages/feedback_ledger.jsonl` | Ledger file. The history import marker is written to `<path>.backfill.json`. |

```yaml
- id: feedback-ledger
  name: '@deepseek-ai/dsh-experimental-feedback-ledger'
```

Writes run through one queue. Unmounting stops accepting events and waits for queued writes.

-----

<a id="ledger-format"></a>
## Ledger Format

Each line is one JSON object with `v: 1`, an `op` of `put` or `delete`, a `kind` of `message` or `session`, an `id`, and a fold timestamp `at`. A reader folds lines by `id`: the line with the greatest `at` wins, and the later line wins a tie. The history import may repeat lines the live path wrote; the fold makes the repetition harmless.

| Kind | `id` | `at` | Members |
|---|---|---|---|
| `message` `put` | `m:<sessionId>:<messageId>` | the entry's `updatedAt` | `rating`, optional `category` and `note`, `createdAt`, `updatedAt`, and the exchange |
| `message` `delete` | same | time the removal entered the log | `sessionId`, `messageId` |
| `session` `put` | `s:<sessionId>:<seq>` | time the remark entered the log | `seq`, optional `category` and `note`, `createdAt`, and the exchange |

The exchange members are all optional: `prompt` (nearest preceding human prompt, at most 4000 UTF-16 code units, `promptTruncated` when cut), `response` (the rated assistant message, or for a Session remark the last assistant message with text, at most 8000 code units, `responseTruncated` when cut), `provider`, `model`, `tools` (distinct tool names called between the prompt and the response), `sessionTitle`, and `cwd`. Only text blocks are copied. Feedback inherited from a fork parent is skipped.

`<path>.backfill.json` records `{ v, completedAt, sessions, lines, failed }` after the import. A present marker suppresses later imports; `failed` lists Sessions whose log could not be read.

<a id="model-experience"></a>
## Model Experience

None, as the ledger copies committed feedback into a file without adding model requests, model context, or Session events.

#### KV Cache effect

None; the plugin never modifies a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One writer per file** — appends are serialized inside one process only; two processes sharing a DSH home may interleave lines.
- **Context is copied once** — a line keeps the exchange as it was when the feedback was recorded; a later compaction or edit of the Session does not update it, and a Session that was never persisted yields lines without an exchange.
- **No retention** — the file only grows; removals and edits append lines instead of rewriting earlier ones.
- **One import per ledger** — the history import reads every stored Session in full once; Sessions listed in `failed` are not retried unless the marker is deleted.
