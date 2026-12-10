---
description: "Image2 composer-mode Host Remote (`ctx.image2`): generate and re-roll image jobs over the shared image-generation kernel, split a generated collage into its panels, write ignorable job session events, and keep workspace-level history and saved inspiration templates. The Web composer reaches it only through the API remotes client."
kind: "package-reference"
---

# @deepseek-ai/dsh-image2-mode

English | [中文](README.zh.md)

Image2 composer-mode Host Remote (`ctx.image2`): `generate` / `regenerate` over the shared [`image-generation`](../image-generation/README.md) kernel, `detectPanels` / `splitPanels` for cutting one generated collage into its panels, ignorable `image2/job-start|progress|end` and `image2/split` session events, and workspace-level history and saved inspiration templates in storage-domain. The Web composer talks to this package only through `@deepseek-ai/dsh-api-remotes/client`. Results stay out of model context.

Public request, value, failure, and event types are exported from the package root and `@deepseek-ai/dsh-image2-mode/types`.

## Summary

Use the Image2 composer Remote (`ctx.image2`) to generate, re-roll, and retry image jobs from the Web composer through the shared image-generation kernel, to cut a generated collage into its panels, and to keep successful prompts as inspiration templates. Progress arrives as ignorable `image2/job-*` session events rather than polling, and workspace-level history persists in storage-domain. The Web composer reaches this package only through the API remotes client. Image2 results stay out of model context. Each job can select permitted parallel reference models; the kernel treats primary slots and those models as one batch when selecting reply mode.

## Table of Contents

- [Remote](#remote)
- [Panel split](#panel-split)
- [Session events](#session-events)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="remote"></a>
## Remote

`modelStatus()` returns the latest [`grsai-model-status`](../grsai-model-status/README.md) observation without contacting the vendor, or `null` when that optional monitor is absent. The observation covers exact vendor routes, including quality-specific variants; it is Host-wide and is not persisted in Session events.

| Method | Request | Success `value` | Rejected `error.code` |
|---|---|---|---|
| `generate` | `{ sessionId, prompt, generationPrompt?, model?, includeReferenceModels?, referenceModels?, returnOnStart?, aspectRatio, variants, slotMasterCount?, images?, inspiration? }` | `{ jobId, snapshot }` | `session-not-found` |
| `regenerate` | `{ sessionId, jobId }` | `{ jobId, snapshot }` (a new job) | `session-not-found`, `job-not-found` |
| `retrySlot` | `{ sessionId, jobId, index, model? }` | `{ jobId, snapshot }` (merged) | `session-not-found`, `job-not-found`, `slot-not-found` |
| `cancel` | `{ sessionId, jobId }` | `{ cancelled }` | `session-not-found` |
| `list` | `{}` | `{ items }` (newest first) | — |
| `setFavorite` | `{ jobId, favorite }` | history row | `job-not-found` |
| `delete` | `{ jobId }` | `{ absent: true }` | — |
| `detectPanels` | `{ sessionId, image }` | `{ boxes }` (empty when nothing to split) | `session-not-found` |
| `splitPanels` | `{ sessionId, image, boxes }` | `{ splitId, panels }` | `session-not-found` |
| `listTemplates` | `{}` | `{ items, order }` (newest first) | — |
| `saveTemplate` | `{ title, prompt, model?, aspectRatio?, thumbnail? }` | the saved template | — |
| `renameTemplate` | `{ id, title }` | the updated template | `template-not-found` |
| `deleteTemplate` | `{ id }` | `{ absent: true }` | — |
| `setTemplateOrder` | `{ ids }` | `{ ids }` | — |

For the built-in `tpl-miniso-logo` inspiration, `generate` composites the fixed red wordmark onto each admitted source without calling a model. The deployment attachment limits apply; each Image2 job stores up to eight results, so one submission can open several jobs. With `returnOnStart`, the response names the first job; subsequent job events carry their own ids. Successful images and individual failures remain in the results and history. `regenerate` repeats the fixed overlay; slot retry is unavailable.

Profile shutdown and Session disposal stop admitted generation, regeneration, and slot retries and wait for their terminal records before closing their resources. A terminal-record failure after an early acknowledgement remains a shutdown failure until the same job writes a complete terminal history snapshot and flushes its Session events. Forced process termination or direct root disposal without the profile shutdown preparation can interrupt that work.

An ordinary edit of several images, such as two images with `换不同的背景`, opens one job with one slot per source image, whatever `variants` the composer sent. Slot `i` sends only image `i` and the same prompt, so the job has one Conversation Node and one history row. The row and the job events record `eachImage` and use the source count as `variants`, which may be 3 or 5. The `image2.variants` entitlement does not apply to that count, because the user did not choose it; the daily quota still counts every slot. `retrySlot` re-runs one slot with its own source image, and `regenerate` replays the whole mapping. `参考三图合成一张海报` and `合成海报分别出两版` stay one joint reference; `variants` remains the output count of that reference. `分别出两版` alone, or `改背景，分别出两版`, throws before any job starts. A prompt where one image acts on another, such as `把图1的衣服换到图2的模特身上`, `将图片1的款式替换成图片2的款式`, or `把产品放到这个背景里`, stays one joint reference as it did before. A prompt that asks for both an ordinary edit and a composite, that pairs a cross-image request or a shared reference with `每张` or `分别`, or that edits every image while reference-model runs are on, throws before any job starts. The reference-model case has its own sentence, which names the switch. The composer shows that error in the existing submit report. Image2 does not open `ask_user_question`. A request with a built-in `inspiration`, `slotMasterCount`, or a `generationPrompt` that still differs from `prompt` after trimming (an `@主体` compile) keeps its existing reading. A saved template is only a prompt the user wrote, so it is read like the same words typed now.

`generate` normally waits for the kernel `result`. With `returnOnStart: true`, it returns the job id and opening snapshot after the Session receives the start event; the Host continues the run and publishes its outcome on the Session event stream. A refusal before the job starts rejects the request. Service disposal aborts and waits for these background runs; when session projections are mounted, restart recovery handles jobs left open. `regenerate` re-rolls a recorded job: the prompt, compiled prompt, references, model, ratio, slot count, and `includeReferenceModels` flag and reference subset all come from that job's history row rather than from the composer, and the run opens a new `jobId` with its own Conversation Node and history row, so the pictures the reader is looking at stay where they are. The row's own model is judged against this composition's entitlements again, so a downgraded account cannot keep running a model off an old row. `retrySlot` re-runs one slot of a settled job under the same `jobId`: its checkpoints merge into that job's own progress/end events and history row, and calls are serialized per job so two retries never interleave. An optional `model` on `retrySlot` overrides the job's own model + quality for this one slot only — a downgrade retry away from an unstable model — and fails loud (same validation as `generate`'s `model`) when it names a route the target model cannot take; the job's own `model`/`imageSize` never change from a retry, only the merged slot picks up a `model` field when it ran on an override. Soft `cancel` blocks unstarted slots; in-flight vendor requests are not aborted. Missing `baseUrl` or API key fails loud from the kernel on the first generate. Reference images are admitted through the attachment store, then passed to the kernel.

The history row opens when a job first checkpoints. It stores each in-flight vendor `taskId` in session progress, so restart recovery calls `ImageGenerationService.resume` for checkpointed tasks instead of submitting another generate request; slots without a checkpointed task settle with a local restart failure and remain retryable.

Each slot's terminal `error`, when present, comes with `errorSource: 'vendor' | 'local' | 'quota'` — `vendor` for an HTTP-level rejection, an unreachable endpoint, or a processing timeout from the MONO_IMAGE vendor itself; `local` for this service's own configuration, code, or downstream I/O (persisting the result); `quota` for a daily-quota refusal — plus an optional `errorDetail` carrying the vendor's own raw rejection text when its response body had one. The kernel (`@deepseek-ai/dsh-image-generation`) classifies vendor and local failures and the Remote passes both through unchanged. A quota refusal, whether the balance is zero or only short of the requested count, sets every failed slot's `error` to `生成失败：服务商报错，请稍后再试` and `errorSource` to `quota`. That sentence contains no limit and no remaining count. Session events omit `errorSource: 'quota'`. The history row keeps it so inspiration-template counting can tell the refusal from a vendor failure that uses the same sentence. Older history rows whose `error` contains `今日额度` and that have no `errorSource` remain refusals.

`prompt` is what the user wrote and what the task card and history show; `generationPrompt` is what the vendor receives (the Image2 UI compiles `@subject` chips into `参考图N（name）` before calling). Omit it when the two are identical. `model` is the UI-facing model + quality pair, not a vendor model id; each model takes only the quality tiers its capability table exposes:

| UI model | Quality | Vendor `model` | `imageSize` |
|---|---|---|---|
| GPT Image 2 | standard | `gpt-image-2` | omitted |
| GPT Image 2 | hd 4K | `gpt-image-2-vip` | `4K` |
| GPT Image 2.5 | standard | `gpt-image-2.5` | omitted |
| GPT Image 2.5 Sunburst | hd 2K / 4K | `gpt-image-2.5-sunburst` | `2K` / `4K` |
| GPT Image 2.6 | hd 1K (UI: standard) | `gpt-image-2.6` | `1K` |
| GPT Image 2.6 Flare | hd 2K / 4K | `gpt-image-2.6-flare` | `2K` / `4K` |
| GPT Image 2.6 Sunburst | hd 2K / 4K | `gpt-image-2.6-sunburst` | `2K` / `4K` |
| Nano Banana 2.1 | hd 2K / 4K | `nano-banana-2.1` | `2K` / `4K` |
| Nano Banana 3 | Standard (1K) / HD 2K / HD 4K | `nano-banana-3` | `1K` / `2K` / `4K` |

`gpt-image-2` supports standard and HD 4K; its VIP route receives `quality: 'medium'`. `gpt-image-2.5` is standard-only, `gpt-image-2.5-sunburst` is HD-only (2K/4K), `gpt-image-2.6` is stored as HD 1K; the Image2 control labels that tier standard, and the vendor request still sends `imageSize: '1K'`, `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` are HD-only at 2K/4K, and choosing either model starts at 2K (the kernel sends them as `WIDTHxHEIGHT` pixel dimensions, like Sunburst; a request that names 1K is rejected; selections of these two ids are stored on the optional `modelV5` event field), and `nano-banana-2.1` offers HD 2K/4K (sending that size); older standard history and templates remain readable, and reuse selects HD 2K. The HD arm names `size` so a history row records the resolution it ran at. Every arm also carries two optional axes (`Image2ModelAxes`): `background: 'transparent'` for an alpha canvas (GPT Image 2 VIP and sunburst), and `effort` (`auto` / `low` / `medium` / `high` / `xhigh` / `max`), the vendor's compute-quality field, forwarded only for a non-`auto` value on sunburst and on the 2.6 Flare and Sunburst routes (the latter two take `auto` / `low` / `medium` / `high` only). Support for either is model-dependent and the boundary validates them by value, not by pairing. An omitted `model` defaults to GPT Image 2.5 standard, opaque, vendor-default effort. `retrySlot` replays the history row — its `generationPrompt`, `model` (axes included), aspect ratio, and references — never the composer's current settings, so a re-run fills the hole with the recorded settings, except that an older Nano Banana 2.1 standard row runs at HD 2K; a caller may also pass a `model` override for that slot.

`includeReferenceModels` defaults to off. When true, the Host runs the requested `referenceModels` subset of `image2ReferenceChoices` alongside the primary run; an omitted subset retains the old all-applicable default, while an empty list runs no references. The Host filters against current model, 1K, and 2K entitlements before opening reference results, then checks each selected model for quota and charges only committed images. The applicable models are: every primary except GPT Image 2.6 and its Flare and Sunburst routes also calls GPT Image 2.6. GPT Image 2 keeps GPT Image 2.5; GPT Image 2.5 and GPT Image 2.6 keep each other; GPT Image 2.5 Sunburst keeps GPT Image 2 and omits GPT Image 2.5 because it shares that route; the GPT Image 2.6 Flare and Sunburst routes likewise omit GPT Image 2.6; GPT Image 2.6 omits only itself. Nano Banana Fast, Nano Banana 2 Lite, and Nano Banana 2.1 each add one reference, except a Nano Banana 2.1 primary, which omits itself and also calls GPT Image 2.5. The Sunburst and Flare variants are not reference ids. Nano Banana 3 has six unrestricted references. The other primary models have five. Every reference uses the same compiled prompt, aspect ratio, and references; per-slot masters use the first primary slot's reference list. GPT Image 2.6 receives `imageSize: '1K'`. Nano Banana 2.1 receives `imageSize: '2K'`. Other reference calls omit it. Each result has an independent generating/succeeded/failed state in the job snapshot, and one failure does not stop the other calls. Entitlements are checked per reference model; only committed images spend quota. A GPT Image 2.6 reference spends `image2.referenceModel` and `image2.hdSize` for `1K`. A Nano Banana 2.1 reference spends `image2.referenceModel` and `image2.hdSize` for `2K`. A Nano Banana 2.1 primary spends `image2.model` and `image2.hdSize` for `2K` or `4K`. The `nano-banana-2` id remains accepted in historical results but is not called.

```yaml
- id: image2-mode
  name: '@deepseek-ai/dsh-image2-mode'
```

The service injects `storageDomain`, `sessions`, `imageGeneration`, and `attachments`. History lives in the `image2_history` domain, `jobs` table, keyed by job id; the templates a reader saved live in their own `image2_templates` domain (version 1) — the `templates` table keyed by template id, and the card arrangement in the domain's global slot. They are separate domains on purpose: a template outlives the run it was saved from, so deleting that run's history row must not take the template with it. A template's `thumbnail` is an already-stored attachment reference, so a card shows the picture its prompt made without copying any bytes, and the arrangement's ids are stored without being interpreted — built-in template ids belong to the Web client, and an id no build knows simply never matches a card. The version 3 history schema accepts the optional `includeReferenceModels` flag, selected `referenceModels` subset, optional per-model results, and optional `inspiration`; older rows remain valid when those fields are absent. `generate` accepts optional `inspiration` (`id`, `origin` of `builtin` or `saved`, and optional `name`). A generate that is sent to the kernel and carries it adds one use to `image_inspiration_template_usage.json` in the json storage directory — the same directory as `product_template_usage.json`, which the shipped profile places at `storages/` under the tenant home — before the kernel call. A later vendor or local failure still counts. The count is once per job, including a job that also runs reference models or several variants. Quota refusal, `retrySlot`, panel detection, and panel split do not count. The file is `{ "version": 1, "entries": [ { "id", "origin", "name", "count", "updatedAt" } ] }` with an ISO-8601 `updatedAt`. `name` is empty when the sender did not provide one, and a later count does not replace a known name with an empty one. The write locks the file and replaces it atomically; unlike the storage-domain unit writer, it does not fsync. On first open, a history row counts when it already stores `inspiration`, or when `prompt` equals exactly one built-in or saved template. A row that matches nothing, matches more than one template, or never left a quota refusal is skipped. `image_inspiration_template_usage.backfill.json` records that this scan finished so a restart does not count those rows again. `regenerate` repeats the row's `inspiration` and counts again when that new job is sent. Session events do not carry the template id. The history schema declares `invalidRecords: 'backup-and-skip'` so a row that still names a retired selection is moved aside when the backend can, and declares no `compatibleVersions`, so an older medium version is rejected rather than migrated.

<a id="panel-split"></a>
## Panel split

A generated image is often a collage: several shots on one canvas, separated by a thin band of one colour. `detectPanels` reads that layout and proposes boxes; `splitPanels` cuts the boxes the caller confirmed and commits each panel as its own attachment, so a panel is downloaded, re-used as a reference, and replayed exactly the way a generated image is. Splitting never happens on detection alone — a reading of pixels can be wrong in ways a person spots instantly, so the two steps are separate operations and only the second one costs anything.

Detection is geometric, not semantic: a reduced greyscale copy of the stored image (longest edge 1024) is cut recursively along bands whose every line is flat and one colour, alternating axis, so `1+3`, `2×2`, and a column of stripes all read without a grid being declared. A collage that draws no such band — panels butted straight together, or parted by a line one pixel wide that no flatness test holds on to once the encoder has been over it — is read a second way, on the lines where the picture changes across in full, which is what a panel edge does and what nothing inside a photograph does; a band counts only where the lines flanking it carry different pictures, so a pale strip inside one photograph stays picture. Bands at an edge are trimmed rather than cut on, a block with no picture in it is dropped, and a reading that yields fewer than two or more than `IMAGE2_MAX_PANELS` (16, under the default `maxImagesPerMessage`) panels is reported as nothing to split. Both the pure detector (`detectImage2Panels`) and that cap are exported from the package root.

`splitPanels` refuses — loudly, as a caller defect rather than a business failure — a box count outside `1..16` or a box that is not whole pixels inside the source image. Panels keep their source's encoding family (an animated GIF yields a still PNG) and are named after the source's own display name (`collage.png` → `collage-01.png`), falling back to `panel-NN`.

<a id="session-events"></a>
## Session events

One `image2/split` event records each committed cut: a branded `splitId`, the source reference, the boxes used, and the committed panels in the same order. It is written once, after every panel is stored, so a reader who reopens the Session rebuilds the same card from the log rather than from anything the browser kept. Each `image2/job-*` event carries a branded `jobId`, whole-run snapshot checkpoint, and request echo (prompt, optional compiled `generationPrompt`, model selection, optional `includeReferenceModels` and `referenceModels`, aspect ratio, and variants). GPT Image 2 uses the optional `modelV2` field, Nano Banana 2.1 uses the optional `modelV3` field, and GPT Image 2.6 uses the optional `modelV4` field, keeping the original `model`, `modelV2`, and `modelV3` literal sets unchanged; older readers can ignore the extensions. Nano Banana 3 uses the optional `modelV6` field on the job or its retried slot. The optional reference-model checkpoint keeps each model's status and committed image in the same event stream. Runs that include a GPT Image 2.6 reference write `referenceModelsV4`. Runs that include a Nano Banana 2.1 reference and no GPT Image 2.6 reference write `referenceModelsV3`. Runs with a GPT Image 2.5 reference and neither of those ids write `referenceModelsV2`. Other runs retain `referenceModels`. Current readers normalize `referenceModelsV4`, then `referenceModelsV3`, then `referenceModelsV2`, then `referenceModels`; older readers can ignore the extensions and still render primary results. Older events remain readable without the optional fields. Every event uses the envelope `ignorable: true`. `SESSION_FORMAT_VERSION` is not bumped. Start and end publish immediately; progress is for animation-frame Conversation Nodes. Nothing from this family enters a model request.

## Split an image into layers

In Image2, choose Split layers on an existing result or choose Upload an image to split from the Image2 menu. Both entries send one source image to `splitLayers`. The Host applies the Nano Banana 3 2K entitlement, checks the transparency of the returned layers, and saves an aligned stack. The viewer can switch among the source, the composite, and individual layers, with PNG export for each layer. An ignorable `image2/layers` event records the stack and its provider so the result can be reopened in the Session. Split panels crops a collage into its constituent panels.

For a new transparent image, select Nano Banana 3 and choose Transparent background in the Background menu. See the [image-generation README](../image-generation/README.md) for native provider configuration.

<a id="model-experience"></a>
## Model Experience

None, as the Remote writes ignorable session events and a Host-owned history sidecar while registering no tool, prompt, or model-facing context.

#### KV Cache effect

Independent. Image2 jobs do not touch a model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Hard abort has no end event** — a kernel `AbortSignal` rejection after start can leave a start/progress trail without `image2/job-end`; the Image2 UI uses soft cancel.
- **Each-image reading** — an ordinary multi-image edit gives each source image one slot of one job and ignores the count menu; several versions per source image are not supported yet. Explicit composites, posters, shared references, and prompts where one image acts on another stay joint. A prompt with no edit and no version count stays joint. A version count without an explicit composite or shared reference is refused before any job starts. Image2 cannot ask `ask_user_question` on send; a conflicting prompt is refused with the existing submit error.
- **GIF is a stored result, not a request field** — the kernel already accepts an `image/gif` result for every model. Image2 does not send `output_format`, `frame_count`, or `frame_duration_ms`. GPT Image 2.6 at 1K uses the ordinary non-pixel body: vendor model `gpt-image-2.6`, the aspect-ratio tag, and `imageSize: '1K'`. This repo has no confirmed pixel-dimension requirement for that id.
- **History is not a Session projection** — deleting a Session does not cascade into `image2_history` rows.
- **A split is not in history and is not undoable** — `image2_history` holds generation jobs only, so a split is recoverable from its session event but does not appear in the history dock, and deleting the panels it committed is not offered.
- **A cut is corrected in the client, not here** — `detectPanels` and `splitPanels` take the boxes they are given and never consult a person, so dragging, resizing, adding, re-laying, or retargeting a box before committing lives in the confirmation `ui-image2` draws over the picture.
- **Two crops of one uninterrupted photograph are not split** — the second detection pass cuts only where the picture changes across a whole line at once, so a layout whose pieces are cut from one continuous image with no drawn gutter between them reads as nothing to split.
- **A deleted attachment leaves a picture-less template** — a saved template points at a stored image it does not own, so a card whose picture is gone still applies its prompt but draws an empty frame.
- **An edited prompt is not identified** — history backfill counts a row that has no stored `inspiration` only when `prompt` equals exactly one built-in or saved template. An edited prompt, or the same prompt on both a built-in and a saved template, is skipped.
- **An older history medium is rejected** — pre-release stance: there is no migration between `image2_history` domain versions, so an existing medium from before version 3 (or one holding a retired UI model such as Seedream, flare, or nano-banana-2) must be removed or scrubbed before the domain reopens; with `invalidRecords: 'backup-and-skip'`, a single bad row can be moved aside without blocking startup when the backend supports it.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

History rows live in the `image2_history` domain's `jobs` table and are intentionally not a Session projection. Keep the None Model Experience short form at exactly three non-empty lines for the package-readme gate.

No runtime invariant companion is published; job events are ignorable informational records, the private typed writer owns history-row mutations, and the domain schema validates rows on reopen; no second authority exists.

</details>
