---
description: "Image-generation service kernel (`ctx.imageGeneration`) over the MONO_IMAGE HTTP vendor, shared by the generate-image chat tool and the Image2 mode. Configure the vendor base URL, paths, API key, model, and timing budgets from `cordis.yml`."
kind: "package-reference"
---

# @deepseek-ai/dsh-image-generation

English | [中文](README.zh.md)

The image-generation kernel (`ctx.imageGeneration`): one shared vendor face over the MONO_IMAGE HTTP service for every image-generation consumer — the [`generate_image`](../tool-generate-image/README.md) chat tool and the Image2 mode. It validates one request, expands it into parallel variant slots, drives the vendor (`POST` generate, extract a direct URL or poll the result endpoint), retries per slot, supports soft cancellation, and commits each result image through the attachment store. It is intentionally NOT split into a Service Definition / Provider / Consumer trio: there is exactly one vendor, and a second provider would promote the split (see [media/README.md](../README.md)).

## Summary


One shared image-generation path for the `generate_image` chat tool and the Image2 mode, backed by the MONO_IMAGE HTTP vendor. A `generate` call fans out into parallel variant slots, each retried inside its attempt budget and softly cancellable, and every produced image is committed through the attachment store so it survives as a durable reference. Point it at the vendor from `cordis.yml`: base URL, generate and result paths, API key, default model, and timing budgets. The kernel registers no prompt or schema, so consuming tools own every model-visible surface.

## Table of Contents

- [Service](#service)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="service"></a>
## Service

| Method | Behavior |
|---|---|
| `generate(request, options?)` | Returns a run handle: `result` resolves with the terminal snapshot after every slot ended; `cancel()` soft-cancels. `options.signal` hard-aborts in-flight vendor requests and rejects `result`; `options.onUpdate` receives a fresh snapshot after every slot change. |
| `resume(request, options?)` | Polls the checkpointed `request.taskId` for `request.model` without submitting a new generate request, then persists the recovered image or returns a terminal failure snapshot. `taskId` is present in updates while the vendor task is in flight. |

The request carries `prompt` (1..8000), `aspectRatio` (`1:1` / `3:4` / `9:16` / `4:3` / `16:9`), `variants` (`1` / `2` / `4` / `6` / `8`), optional `referenceImages` (at most 6; each an http(s)/data URL or an admitted attachment, never deduplicated here; omit when `slotReferenceImages` is set), optional `slotReferenceImages` (one list per variant, each at most 6; slot `i` sends list `i`), an optional `model`, an optional `imageSize` (`1K` / `2K` / `4K`), an optional `quality` (`auto` / `low` / `medium` / `high` / `xhigh` / `max`), and an optional `background` (`transparent`). Consumers own defaulting: the tool defaults `aspectRatio` to `1:1`, the Image2 UI to `9:16`.

A standard-quality request omits `imageSize` — that omission is what selects the vendor's default resolution, so there is no "standard" size value to send. For every HD model except `gpt-image-2-vip`, `imageSize` is written into the vendor body as-is beside the `aspectRatio` tag. `gpt-image-2-vip` has no `imageSize` field and rejects ratio tags, so the kernel converts the `aspectRatio` tag plus `imageSize` into that model's `WIDTHxHEIGHT` string and sends no `imageSize`. `quality` and `background` are forwarded verbatim only when present — an omitted `quality` sends no field (the vendor's own default), and support for either is model-dependent (the kernel never infers or checks). The terminal snapshot echoes the `model` actually sent, plus `imageSize`, `quality`, and `background` for whichever the request carried. Which vendor model a UI-facing model name resolves to is the consumer's business: the Image2 mode maps its two visible models onto `gpt-image-2.5` / `gpt-image-2.5-sunburst`, and this kernel only sends what it is handed.

Per slot: up to `maxAttempts` vendor attempts; each attempt polls the result endpoint every `pollIntervalMs` until the configured whole-run `timeoutMs` deadline. An accepted task may therefore finish after two minutes when the deployment grants a longer budget. Terminal failed tasks and authentication refusals end polling with the vendor error. Soft cancel only blocks the next attempt or unstarted slot — an in-flight vendor request runs to completion because it is likely already billable. Result bytes are downloaded (`redirect: 'error'`) and committed via `ctx.attachments.saveImage` with its own retry loop, so a transient download failure never re-bills the vendor; an image above the attachment admission limits fails its slot with the admission error.

The `./slot-result` subpath exports `imageGenerationSlotFailure(index, error, errorSource?, errorDetail?)` to project a slot's error fields after the caller decides that the slot failed. It omits absent vendor detail fields and carries no mutable state.

New generation passes the resolved model and base URL through the `image-generation/admit` waterfall before reference loading or vendor submission. An admission rejection rejects the run result without sending a generate request; each listener delegates with `next()`. [`grsai-model-status`](../grsai-model-status/README.md) optionally uses this hook to block announced maintenance routes. `resume` collects existing vendor tasks without new-generation admission.

For `async` vendor replies, `ImageGenerationSlot.taskId` is the vendor task id that consumers can checkpoint. After a process restart, `ImageGenerationService.resume({ taskId, model })` collects that task without billing a second generate request; a missing or expired task settles as a failure.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | omitted | MONO_IMAGE vendor base URL. No default: a composition without it loads successfully and the first `generate` call fails loud. Deployments derive it from `MONO_IMAGE_BASE_URL`. |
| `generatePath` | `/v1/api/generate` | Vendor generate path under `baseUrl`. |
| `resultPath` | `/v1/api/result` | Vendor result-polling path under `baseUrl`. |
| `apiKey` | omitted | Literal vendor API key. A non-empty value wins over `apiKeyEnv`. There is no built-in key. |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | Environment variable holding the vendor API key. |
| `model` | `gpt-image-2.5` | Vendor model used when a request omits `model`. |
| `timeoutMs` | `180000` | Whole-run budget (ms) across every slot and attempt. |
| `pollIntervalMs` | `3000` | Interval between vendor result polls (ms). |
| `replyType` | `json` | Vendor `replyType` for the generate call: `json` (synchronous) or `async` (task id, then kernel-driven polling). Set `async` when a proxy read timeout is shorter than a slow high-quality render. |
| `maxAttempts` | `3` | Vendor attempts per slot. |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY
```

<a id="model-experience"></a>
## Model Experience

Indirectly, through dsh-tool-generate-image: the kernel registers no prompt or schema; the tool owns every model-visible surface.

#### KV Cache effect

The kernel contributes no model context; only the registered tool schema and its retained results affect tokens and cache reuse.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No result-image resize**: an image whose intrinsic single side exceeds the attachment admission limit (2000px) fails its slot with the admission error; the kernel never resizes behind the admission policy.
- **Declared media type on persist**: the committed media type comes from the vendor response `content-type` (unknown types fall back to `image/png`); the attachment store verifies it against the decoded bytes, so a lying vendor header fails that slot.
- **No result-side deduplication**: identical vendor output across slots commits once per slot under the content-addressed store (same `attachmentId`), by design.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The vendor generate/result paths must stay aligned with the MONO_IMAGE service; `timeoutMs` owns the polling deadline. Keep the indirect Model Experience short form at exactly three non-empty lines for the package-readme gate.

No runtime invariant companion is published; every run keeps its mutable state inside the handle it returns, so the service owns no cross-call event sequence or shared mutable data beyond the tool registry's and attachment store's own contracts.

</details>
