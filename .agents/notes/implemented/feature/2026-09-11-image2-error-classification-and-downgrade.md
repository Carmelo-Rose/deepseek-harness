# Agent Note: Image2 vendor/local error classification and flare/sunburst downgrade retry

Status: implemented

English | [中文](2026-09-11-image2-error-classification-and-downgrade.zh.md)

## Problem

A failed Image2 or `generate_image` slot showed one bare string (`图片生成服务返回 HTTP 400`) with no signal of whose problem it was: the MONO_IMAGE vendor rejecting the request, or this codebase's own configuration/code/I-O. `gpt-image-2.5-flare` and `gpt-image-2.5-sunburst` are the two vendor models most prone to outright rejection (observed: HTTP 400 with `{"error": "Your request has been blocked for safety reasons."}`), and a batch that fails on one of them had no in-place recovery — only the existing per-slot "retry with the same model" button, which reproduces the same rejection. Committed tiles also only ever showed pixel dimensions on hover, with no way to see which model or quality tier had produced a given picture — a gap that matters once one slot in a batch can be regenerated on a different model than the rest.

## Decision

**Kernel (`packages/media/image-generation`).** `ImageGenerationSlot` gains `errorSource?: 'vendor' | 'local'` and `errorDetail?: string`. A `VendorFailure` error class (message plus optional raw vendor `detail`) is thrown at every vendor-attributable site in `runSingleGeneration`/`pollResult`: a non-2xx generate/poll response (classified by a small keyword check — `safety`/`blocked`/`polic` in the vendor's own text yields "内容被供应商安全策略拦截，请调整描述后重试", anything else a generic HTTP-status line), an unreachable endpoint, and the whole-run and poll timeouts. `extractVendorErrorMessage` reads the vendor's own `error`/`message`/`error.message` fields the same way `extractImageUrl`/`extractTaskId` already read the success shape. Everything else — a persist/download failure, a caught error that is not a `VendorFailure` — classifies as `local` by default (unknown is treated as this codebase's own fault, not the vendor's).

**image2-mode.** `Image2JobSlot` mirrors the two kernel fields plus a new `model?: Image2ModelSelection`, present only on a slot whose image or failure came from a model different from the job's own `snapshot.model` — i.e. a downgrade retry. `Image2RetrySlotRequest` gains an optional `model` override, validated by the same `isImage2ModelSelection` check `generate` already runs; omitting it replays the job's own model, unchanged. `mergeSlot` no longer overwrites the whole snapshot's top-level `model`/`imageSize` from the retried run (previously a no-op since every retry replayed the same model) — it now keeps the job's own identity fixed and tags only the retried slot with the override selection when one was given. `spec.ts`'s `slotSchema` gains the three fields as fully optional (`modelSelectionSchema` moved above `slotSchema` so it can reference it); the domain stays at `version: 2`, the same precedent as the earlier `background`/`effort` axis widening. No `SESSION_FORMAT_VERSION` bump: `image2/job-*` events already carry ignorable, additive-only payloads.

**`generate_image` tool.** `FailedSlot` mirrors `errorSource`/`errorDetail` (kernel passthrough only — this tool has no model picker, so no downgrade support), keeping the shared `ImageGallery` failure rendering consistent across both surfaces.

**Client (`ui-image2`).** `FailureExtras` renders a locale-owned source tag (`failure.source.vendor` / `failure.source.local`) next to the existing error line; when `errorDetail` is present it adds a `failure.detail.show`/`hide` toggle that reveals the vendor's raw text in a `<pre>`, verbatim — the friendly summary line is canned Chinese, but nothing about the vendor's own wording is translated or dropped. `Image2SlotGallery` takes a `jobModel` prop (threaded from the `image2-job` Conversation Node's `model`, which `Image2JobEventData` already carried but the node never read) and labels every succeeded tile with `{model} · {quality}` (`slot.model ?? jobModel`, so a downgraded tile shows its own model). When `jobModel.model` is `gpt-image-2.5-flare` or `gpt-image-2.5-sunburst` and at least one slot is failed, a `DowngradeBanner` offers `gpt-image-2` and `gpt-image-2.5` (both resolved to their standard-quality route via the existing `image2SelectModel` helper) through a `Menu`; picking one calls the now-model-aware `retrySlot` once per currently-failed index. The threshold is "any failure on an unstable model", not a fraction of the batch — these two models are known-unstable, so the recovery path should surface on the first sign of trouble rather than wait for a majority to fail.

## Alternatives considered

**Auto-pick one fallback model instead of offering a choice.** Rejected: the two candidate models (`gpt-image-2`, `gpt-image-2.5`) render visibly differently, and the person who requested flare/sunburst in the first place is best placed to pick which trade-off they want back.

**Translate the vendor's raw rejection text into Chinese instead of showing it verbatim.** Rejected: a canned translation would lose exactly the diagnostic detail (the vendor's own wording) someone escalating a support case needs; the friendly summary line covers the common case, the raw text stays one click away.

**Open a second job card for a downgrade retry instead of retrying in place.** Rejected: the existing single-slot `retrySlot`/`mergeSlot` mechanism already exists precisely so a re-run fills the hole in its own grid instead of forking a second card; a downgrade retry is the same mechanism with one more optional field, not a new one.

**Let a retried slot's model overwrite the whole snapshot's top-level `model`/`imageSize`.** Rejected (this is what the code did before this change, harmlessly, because every retry replayed the same model): once a retry can run on a different model, that overwrite would mislabel every other slot in the batch as having used the downgrade model. The job's own `model`/`imageSize` now stay fixed at the job's identity, and only the tile that actually ran on the override carries its own `model`.

## Consequences

`ImageGenerationSlot`, `Image2JobSlot`, and `FailedSlot` each grow two or three always-optional fields; every existing reader that does not know them keeps working unchanged, and the `image2_history` domain schema widens without a version bump. `Image2RetrySlotRequest` grows one optional field with the same fail-loud validation `generate` already has. The downgrade affordance is Image2-only — `generate_image` has no model selector to downgrade into. A job whose slots span two models after a downgrade retry is a new (if narrow) state: the job-level `model`/`imageSize` name the batch's original model, and per-slot `model` is the source of truth for what actually produced any one picture.

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` pins the vendor/local classification (a safety-keyword body, a generic vendor rejection body, a non-JSON HTTP error, an unreachable endpoint, and a persistence failure). `packages/media/image2-mode/tests/image2-mode.spec.ts` pins a downgrade retry's per-slot `model` tag, the job-level `model`/`imageSize` staying fixed across it, and the override validation rejecting an illegal model/quality route. `packages/media/tool-generate-image/tests/tool-generate-image.spec.ts` pins the `errorSource`/`errorDetail` passthrough. `packages/client/ui-image2/tests/generate-image-row.client.spec.tsx` pins the source tag and expandable detail; `packages/client/ui-image2/tests/composer.client.spec.tsx` pins the downgrade banner's presence (and absence for a stable model), the per-index `retrySlot` calls it fires, the composer's `retrySlot` face forwarding the override, and the per-tile model badge.

## Related

- [Generate Image and the Image2 mode](2026-08-21-generate-image-and-image2-mode.md) — owns the kernel/image2-mode/tool package split and the `failedSlots` success-shaped-value design this change adds detail to.
- [Add the gpt-image-2.5 family to Image2](2026-09-09-image2-add-gpt-2-5-models.md) — owns the five-model route table and per-model capability this change reads (`IMAGE2_MODEL_CAPABILITIES`, the flare/sunburst HD-only routes).
- [Image2 effort flyout per model and 8-way variants](2026-09-11-image2-effort-flyout-and-variants-8.md) — owns `image2SelectModel` and the per-model `Menu` pattern this change reuses for the downgrade picker.
