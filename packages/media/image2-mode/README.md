# @deepseek-ai/dsh-image2-mode

English | [中文](README.zh.md)

Image2 composer-mode Host Remote (`ctx.image2`): `generate` / `cancel` over the shared [`image-generation`](../image-generation/README.md) kernel, ignorable `image2/job-start|progress|end` session events, and workspace-level history in storage-domain. The Web composer talks to this package only through `@deepseek-ai/dsh-api-remotes/client`. Results stay out of model context.

Public request, value, failure, and event types are exported from the package root and `@deepseek-ai/dsh-image2-mode/types`.

## Remote

| Method | Request | Success `value` | Rejected `error.code` |
|---|---|---|---|
| `generate` | `{ sessionId, prompt, aspectRatio, variants, images? }` | `{ jobId, snapshot }` | `session-not-found` |
| `cancel` | `{ sessionId, jobId }` | `{ cancelled }` | `session-not-found` |
| `list` | `{}` | `{ items }` (newest first) | — |
| `setFavorite` | `{ jobId, favorite }` | history row | `job-not-found` |
| `delete` | `{ jobId }` | `{ absent: true }` | — |

`generate` waits for the kernel `result`. Progress is the session event stream, not HTTP polling. Soft `cancel` blocks unstarted slots; in-flight vendor requests are not aborted. Missing `baseUrl` or API key fails loud from the kernel on the first generate. Reference images are admitted through the attachment store, then passed to the kernel.

```yaml
- id: image2-mode
  name: '@deepseek-ai/dsh-image2-mode'
```

The service injects `storageDomain`, `sessions`, `imageGeneration`, and `attachments`. History lives in the `image2_history` domain, `jobs` table, keyed by job id.

## Session events

Each `image2/job-*` event carries a branded `jobId` plus a whole-run snapshot checkpoint and the request echo (prompt, aspect ratio, variants). Every event uses the envelope `ignorable: true`. `SESSION_FORMAT_VERSION` is not bumped. Start and end publish immediately; progress is for animation-frame Conversation Nodes. Nothing from this family enters a model request.

## Model Experience

None, as the Remote writes ignorable session events and a Host-owned history sidecar while registering no tool, prompt, or model-facing context.

#### KV Cache effect

Independent. Image2 jobs do not touch a model request prefix.

## Known Limitations and Deferred Work

- **Hard abort has no end event** — a kernel `AbortSignal` rejection after start can leave a start/progress trail without `image2/job-end`; the Image2 UI uses soft cancel.
- **History is not a Session projection** — deleting a Session does not cascade into `image2_history` rows.
