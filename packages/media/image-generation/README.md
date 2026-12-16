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
| `resume(request, options?)` | Polls the checkpointed `request.taskId` for `request.model` without submitting a new generate request, then persists the recovered image or returns a terminal failure snapshot. After an expired original deadline, it makes one bounded result query; a pending task fails with its id retained. |

Image2 can also use the optional `ctx.imageLogoRemoval` processor provided by the [product pipeline](../product-pipeline/README.md#service). It takes verified attachment bytes and returns an edited PNG or JPEG. An uncertain detection or repair failure rejects that image.

`resolveImageReferenceDispatch`, from the `@deepseek-ai/dsh-image-generation/reference-dispatch` subpath, reads one prompt and a source-image count into `joint`, `each`, or `clarify`. It does not call the vendor. Image2 and `generate_image` use it before they build kernel requests. An ordinary edit of two or more images is `each`: one edit of each source image. This reading does not include the caller's output count; Image2 and `generate_image` apply it when they build kernel requests. An explicit composite, poster, or shared reference is `joint`, including when it also names a version count. A prompt where one image acts on another is also `joint`, as every multi-image request was before: images called by number or position (`图1`, `图片2`, `第二张`, `另一张`), putting a product or garment onto another picture (`换到`, `放到`, `穿上`, `身上`), or borrowing a reference's look. A shared reference (`一起参考`) may also edit. When either kind of prompt also says every image is edited on its own (`每张`, `分别`), it is `clarify`. A version count without those phrases, or a conflicting prompt, is `clarify`. `clarify` carries a reason: `conflict` for the prompt itself, `reference-models` when an each-image edit also asked for reference-model runs; `imageReferenceClarifyText` has a user sentence for each. A request with `slotReferenceImages` may use any `variants` from 1 to 8, because each slot is its own vendor call; a request with shared references keeps the `VARIANT_COUNTS` values.

The request carries `prompt` (1..8000), `aspectRatio` (`1:1` / `3:4` / `9:16` / `4:3` / `16:9`), `variants` (`1` / `2` / `4` / `6` / `8`), optional `referenceImages` (at most 6; each an http(s)/data URL, an absolute png/jpeg/webp path, or an admitted attachment, never deduplicated here; omit when `slotReferenceImages` is set), optional `slotReferenceImages` (one list per variant, each at most 6; slot `i` sends list `i`), an optional `model`, an optional `imageSize` (`1K` / `2K` / `4K`), an optional `quality` (`auto` / `low` / `medium` / `high` / `xhigh` / `max`), and an optional `background` (`transparent`). Consumers own defaulting: the tool defaults `aspectRatio` to `1:1`, the Image2 UI to `9:16`.

An omitted `imageSize` selects the vendor default for other models; Nano Banana 2.1 instead defaults to HD 2K, including when it is the configured default model. For every HD model except `gpt-image-2-vip`, `imageSize` is written into the vendor body as-is beside the `aspectRatio` tag. `gpt-image-2-vip`, `gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`, `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` have no `imageSize` field and reject ratio tags, so the kernel converts the `aspectRatio` tag plus `imageSize` into that model's `WIDTHxHEIGHT` string and sends no `imageSize`. The `-flare` and `-sunburst` ids were added to this list on the vendor doc's word, not a live probe. `quality` and `background` are forwarded verbatim only when present — an omitted `quality` sends no field (the vendor's own default), and support for either is model-dependent (the kernel never infers or checks). The terminal snapshot echoes the `model` actually sent, plus effective `imageSize`, `quality`, and `background` when present. Which vendor model a UI-facing model name resolves to is the consumer's business: the Image2 mode maps its two visible models onto `gpt-image-2.5` / `gpt-image-2.5-sunburst`, and this kernel only sends what it is handed.

In `auto` mode, single 1K, 2K, and vendor-default outputs use `json`. A 4K request, a request with multiple slots, or a caller-marked `partOfBatch` run uses `async`. Each slot submits independently, up to `maxAttempts`. A per-request `replyType` or `maxAttempts` overrides the service configuration. Once the vendor returns a task ID, a failed poll or download never submits another generate request. Normal result polls use `pollIntervalMs` and transient failures back off to `pollBackoffMaxMs`. Generate, polling, response-body reads, and downloads share one deadline. Soft cancel blocks the next submission or unstarted slot while accepted work finishes. Result bytes are committed via `ctx.attachments.saveImage` with a separate persistence retry loop. An image above attachment admission limits fails its slot.

A slot the vendor failed keeps the vendor's own message in `errorDetail` and its raw JSON failure body, cut at 2000 code units, in `errorRaw`, for both an HTTP rejection and a task the vendor reports as `failed`. `errorRaw` is absent when the vendor answered with a non-JSON body or the failure is local.

The `./slot-result` subpath exports `imageGenerationSlotFailure(index, error, errorSource?, errorDetail?)` to project a slot's error fields after the caller decides that the slot failed. It omits absent vendor detail fields and carries no mutable state.

New generation passes the resolved model and base URL through the `image-generation/admit` waterfall before reference loading or vendor submission. An admission rejection rejects the run result without sending a generate request; each listener delegates with `next()`. [`grsai-model-status`](../grsai-model-status/README.md) optionally uses this hook to block announced maintenance routes. `resume` collects existing vendor tasks without new-generation admission.

For `async` vendor replies, `options.onTaskAccepted({ slotIndex, taskId, model, deadline })` must resolve after the consumer's durable write before the kernel polls or downloads. A rejected checkpoint ends the slot with `errorCode: 'task-checkpoint-failed'` and retains its task id. Failed collection also retains the id; successful attachment commit clears it. After a restart, `resume({ taskId, model }, { deadline })` collects that same task under its original absolute epoch-millisecond deadline. If the deadline has passed, one bounded result query can collect an image already returned by the vendor; the query and image download use a fresh configured timeout, then a pending or unconfirmed response fails with the task id retained and no further polling. Omitting `deadline` uses the configured run budget.

`options.onBeforeSubmit(slotIndex, attempt)` runs before each vendor submission and may wait for the caller's durable in-flight checkpoint. `keepCollectingAccepted: true` makes `generate` and `resume` continue bounded result queries for accepted tasks after a timeout or unconfirmed collection error. Each new query uses the same task id and the configured polling backoff; only an explicit vendor failure, a committed image, or caller cancellation stops collection. This option does not retry an acceptance checkpoint that failed.

Result-query HTTP 401/403 responses leave acceptance intact. Before the original deadline, the kernel continues bounded polling and resolves its configured credential again for each query. After that deadline, `resume` makes one bounded result query. When the query window ends with a 401/403, the slot retains its task ID and returns `query-auth-failed`. The consumer must report the unconfirmed outcome and preserve recovery state so it can call `resume` again after repairing credentials. A generate or result response with HTTP 2xx or 400 and status `failed` or `violation` settles as `vendor-task-failed` or `vendor-task-violation`, respectively.

An async submission whose response is lost or lacks a usable image or task id settles with `errorCode: 'submission-outcome-unknown'`, without automatic resubmission. The caller owns the visible report and manual retry decision because acceptance and billing are unknown. Admission and request-validation failures still reject before submission. Other machine-readable failure codes distinguish a rejected vendor request, failed accepted task, exhausted deadline, and failed persistence.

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
| `pollBackoffMaxMs` | `30000` | Maximum interval after transient poll failures (ms), never shorter than `pollIntervalMs`. |
| `replyType` | `auto` | Choose by size and batch. Set `json` to pin synchronous replies or `async` to pin task ID collection. Web Host reads `MONO_IMAGE_REPLY_TYPE`. |
| `maxAttempts` | `3` | Vendor attempts per slot. |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY
```

## Nano Banana 3 transparency and layers

Nano Banana 3 transparent generation uses the Gemini-format API and requires a PNG with actual transparency. The Grsai Gemini-compatible API uses the existing MONO_IMAGE credentials. Set `MONO_IMAGE_NANO_GRSAI_MODEL` if the Grsai model name differs from `gemini-nano-banana-3`.

`MONO_IMAGE_NANO_ALPHA_PROVIDER` and `MONO_IMAGE_NANO_LAYERS_PROVIDER` accept `auto`, `grsai`, or `google`. Auto tries the configured Grsai route first and can move to Google if the submission explicitly rejects the route before accepting a task. Grsai layer splitting submits `nano-banana-3` at 4K through `/v1/api/generate` and collects the complete async result. `splitNanoLayers` wraps a caller instruction with fixed full-canvas PNG output rules, or resubmits the original English vendor prompt for a recorded split that has no instruction. The Host puts the sole opaque PNG first and preserves the order of the transparent foregrounds. With the standard 180-second generation timeout, layer splitting has 360 seconds. A different configured timeout also applies to layer splitting.

For Google, set `GOOGLE_CLOUD_PROJECT` and configure Application Default Credentials for Vertex AI on the service process. The optional `MONO_IMAGE_NANO_GOOGLE_OUTPUT_BUCKET` stores layers in the `dsh-image2-layers/` prefix of an existing Cloud Storage bucket. Grant the service account permission to write and read those objects, and configure lifecycle cleanup for the prefix.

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
- **Each-image reading** — an ordinary edit of several images is read as one edit per source image. This reading does not include the caller's output count. An explicit composite, poster, shared reference, a prompt where one image acts on another (try-on, placing a product into a scene, style reference), or a prompt with no edit and no version count stays joint. The reading is a closed list of Chinese phrases, so a cross-image request in words outside that list is still read as one edit per image. A version count without those phrases, or a conflicting prompt, is `clarify` and does not call the vendor. Several versions of each source image are not supported yet.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The vendor generate/result paths must stay aligned with the MONO_IMAGE service; `timeoutMs` owns the polling deadline. Keep the indirect Model Experience short form at exactly three non-empty lines for the package-readme gate.

No runtime invariant companion is published; every run keeps its mutable state inside the handle it returns, so the service owns no cross-call event sequence or shared mutable data beyond the tool registry's and attachment store's own contracts.

</details>
