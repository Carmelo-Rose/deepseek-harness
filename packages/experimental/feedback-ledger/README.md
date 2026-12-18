---
description: "Host plugin that copies message ratings and Session-level feedback, with the exchange each one describes, into one append-only JSONL ledger a deployment reads without starting the backend."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-feedback-ledger

English | [中文](README.zh.md)

Records every message rating (`feedback/message-put`, `feedback/message-delete`) and every Session-level remark (`feedback/record`) in a local JSONL file, together with the human prompt, assistant response, model, and tool names of the exchange it describes. The Baoluo Gateway reads the file across tenants for its management API; nothing is sent off the machine.

## Summary

Feedback stays authoritative in each Session log. This plugin keeps a denormalized copy beside the tenant's other storages so a reader needs neither the Session format nor a running backend. Live Sessions are flushed and read back from storage; stored Sessions are resumed before edits and use the same event path; each start imports missing feedback from stored Sessions, including after a failed append.

## Table of Contents

- [Composition](#composition)
- [Ledger Format](#ledger-format)
- [Dev Note](#dev-note)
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

Writes run through one queue. Within a batch, rows with the greatest `at` are appended first, so partial appends cannot publish an older put above a legacy deletion; readers must fold by maximum `at`, not file order. Unmounting stops accepting events and waits for queued writes. New directories use POSIX mode 0700; new ledger and marker files use 0600. Existing permissions are untouched.

-----

<a id="ledger-format"></a>
## Ledger Format

Each line is one JSON object with `v: 1`, an `op` of `put` or `delete`, a `kind` of `message` or `session`, an `id`, and a fold timestamp `at`. A reader folds lines by `id`: the line with the greatest `at` wins, and the later line wins a tie. New message rows also carry the source Session `seq`; legacy rows without it remain readable. The writer suppresses recorded sequences. For a newer event, it raises `at` above the current row when the wall clock rolls back or ties; recovered older events get an `at` below the current row so they cannot revive a deleted rating. `createdAt`, `updatedAt`, and the optional delete field `deletedAt` retain source timestamps; legacy deletions use `at` as their removal time.

| Kind | `id` | `at` | Members |
|---|---|---|---|
| `message` `put` | `m:<sessionId>:<messageId>` | `updatedAt`, adjusted for sequence order | `rating`, optional `category` and `note`, `createdAt`, `updatedAt`, and the exchange |
| `message` `delete` | same | removal time, adjusted for sequence order | `sessionId`, `messageId`, `deletedAt` (absent on legacy rows) |
| `session` `put` | `s:<sessionId>:<seq>` | time the remark entered the log | `seq`, optional `category` and `note`, `createdAt`, and the exchange |

The exchange members are all optional: `prompt` (nearest preceding human prompt, at most 4000 UTF-16 code units, `promptTruncated` when cut), `response` (the rated assistant message, or for a Session remark the last assistant message with text, at most 8000 code units, `responseTruncated` when cut), `provider`, `model`, `tools` (distinct tool names called between the prompt and the response), `sessionTitle`, and `cwd`. Only text blocks are copied. Feedback inherited from a fork parent is skipped.

`<path>.backfill.json` records `{ v, completedAt, sessions, lines, failed }` after each startup scan. `lines` counts feedback events considered, including recorded sequences; `failed` lists Sessions whose read or append failed. Existing markers do not suppress recovery. A failed live append is logged; feedback still retained in durable Session logs is retried on the next start. Before appending, the writer discards an invalid unterminated JSON suffix or adds a newline to a complete final row; complete earlier rows remain unchanged.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The writer raises `at` for sequence order and every reader folds by the greatest `at`; change the two together. `tests/ledger-file.spec.ts` keeps real file I/O — it fails an append after one complete row and appends an interrupted suffix — so recovery stays proven against the filesystem rather than a mock.

</details>

<a id="model-experience"></a>
## Model Experience

None, as the ledger copies committed feedback into a file without adding model requests, model context, or Session events.

#### KV Cache effect

None; the plugin never modifies a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One writer per file** — appends are serialized inside one process only; two processes sharing a DSH home may interleave lines.
- **Context is copied once** — a line keeps the exchange as it was when the feedback was recorded; a later compaction or edit of the Session does not update it, and a Session that was never persisted yields lines without an exchange.
- **No retention** — complete rows are retained; removals and edits append lines. Only an invalid unterminated suffix is discarded. Malformed complete rows reject appends and require operator repair before restart recovery can succeed.
- **Startup recovery cost** — every start reads stored Sessions and the existing ledger; deduplication keeps one sequence set per feedback id in memory. Recovery requires retained, readable Session logs and a writable ledger; unpersisted feedback cannot be recovered after process loss, and runtime failures retry on restart.
- **Deployment confirmation** — Gateway/Console sources are external and unverified here. Their readers must tolerate optional message `seq`/`deletedAt`, keep the maximum-`at` fold, and use `createdAt`/`updatedAt`/`deletedAt` rather than adjusted `at` for wall-clock display. Existing paths require a deployment permission audit; POSIX modes do not establish Windows ACL isolation.
