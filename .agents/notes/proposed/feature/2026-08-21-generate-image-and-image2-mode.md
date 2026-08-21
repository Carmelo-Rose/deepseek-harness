# Agent Note: Generate Image and the Image2 mode

Status: proposed

English | [中文](2026-08-21-generate-image-and-image2-mode.zh.md)

## Problem

Workbench ships an Image2 组图器 over the MONO_IMAGE vendor (`POST /v1/api/generate`, poll `/v1/api/result`, model `gpt-image-2`, variants 1/2/4/6, at most 6 reference images, per-slot retries with soft stop). dsh needs the same capability without forking the web ChatView: a chat tool the model can call, plus a dedicated composer mode that bypasses the agent loop entirely. The migration must reuse the vendor contract exactly and land on dsh's composition rules — optional plugins, no advertising in the keyless default composition, vendor calls on the Host, Web composing through slots instead of forks.

Two consumers need one vendor face: the model-facing `generate_image` tool and the (later) Image2 UI mode. A per-consumer vendor copy would duplicate endpoint configuration and diverge on retry/cancel semantics.

## Proposal

Four packages, one vendor:

- `packages/media/image-generation` — `ctx.imageGeneration`: the kernel. Validates one request (prompt 1..8000, aspect-ratio union, variants union, at most 6 references as http(s)/data URLs or admitted attachments), expands variants into parallel slots, drives the vendor with per-slot attempts (`maxAttempts`, default 3), polls every `pollIntervalMs` under the upstream-fixed 120s per-attempt budget, commits each result through `ctx.attachments.saveImage` with its own persistence retry, and enforces a whole-run `timeoutMs`. Not split into a Service Definition/Provider/Consumer trio: there is exactly one provider, and a second provider promotes the split.
- `packages/media/tool-generate-image` — the `generate_image` tool over the kernel. Vendor endpoint configuration lives on the kernel service (one config surface); the tool owns only its `timeoutMs` (default 180000, sized for parallel slots plus retries).
- `packages/client/ui-image2` — the keyed `generate_image` toolview (gallery, lightbox, download) and, in later slices, the Image2 composer mode.
- `packages/media/image2-mode` (pending, slices 3–5) — the `image2` Typert Remote, `image2/job` session events, and workspace-level history/favorites.

Composition: neither the kernel nor the tool enters `dsh-base`; both enter `dsh-web-app`, where a missing `MONO_IMAGE_BASE_URL`/`MONO_IMAGE_API_KEY` loads successfully and the first call fails loud. ACP/CLI mounts the pair through an overlay like `vision.cordis.yml`.

Design decisions:

- **Honest session events, never a forged tool stream.** Workbench's chat mode answers with a synthetic `image2Response` tool call that never ran. dsh records real events: the tool path rides the registry-owned `tool/call`/`tool/result` pair; the Image2 path writes `image2/job` start/progress/end events instead of impersonating the tool pipeline.
- **No image block in the model-visible render.** The tool result renders a text summary (counts, sizes, failure reasons) only. Committed images ride the session as attachments — an image block would follow every later request of the session and poison non-vision routes (the 2000px dimension admission note). The canonical value and `presentationMeta` carry attachment references (`attachmentId`, `mediaType`, `width`, `height`, `bytes`) — never `data:` URLs.
- **Templates never enter the tool schema.** Workbench Image2 templates compile to prompt text plus reference images in the UI; `templateId` stays out of the model-facing surface, so the kernel request is identical for the tool and the mode.
- **Foreground tool execution.** `execute()` awaits every slot: the model must narrate outcomes. Partial failure is still a success-shaped value (images plus `failedSlots` with reasons); only kernel request validation and an unconfigured vendor are `isError`.
- **Soft cancellation.** `cancel()` blocks the next attempt or unstarted slot; an in-flight vendor request runs to completion because it is likely already billable. The caller's `AbortSignal` hard-aborts and rejects the run. A transient result-poll failure keeps polling instead of re-submitting generate (never burn a billed attempt on a poll blip).
- **Intentional default asymmetry.** The tool defaults `aspectRatio` to `1:1` (Workbench tool contract); the Image2 UI defaults to `9:16` (Workbench 组图器). Consumers own defaulting; the kernel requires explicit values.
- **`bytes` on the canonical image entries.** The UI needs a complete `ImageAttachmentRef` to resolve display images through the conversation service, and `bytes` is the one missing small fact. The model seeing exact file size is a benefit, not a leak.
- **The gallery lives outside ui-tool.** `ui-image2` registers the keyed `tool.call.toolview` (the `image_to_prompt` keyed pattern) with its own row chrome; `ui-tool` stays generic. Cross-plugin value imports are forbidden, so `ImageLightbox` moved from `ui-attachment` to the `ui-primitives` baseline library, and the conversation service's outward `IConversation` face gained `resolveImage(sessionId, attachment)` as the sanctioned image-resolution route for tool-owned galleries.

## Alternatives considered

- **Vendor calls inside the tool (the `image_to_prompt` shape)**: rejected — the Image2 mode needs the same vendor face without the tool registry, so the kernel is a service both consumers share; the reverse-promotion tool keeps its own inline vendor call because it has exactly one consumer today.
- **Splitting the kernel into a Service Definition / Provider / Consumer trio now**: rejected — one vendor exists; the shell-seam split is the promotion path when a second provider arrives, not a precondition.
- **A streaming chat tool (progress via tool events)**: rejected for v1 — the registry settles one result per call; the Image2 mode owns live progress through `image2/job` events instead, so the chat tool stays a single foreground outcome.
- **Resizing oversized results at admission**: rejected — the attachment admission policy is the authority; a silent resize behind it would move the policy boundary into the vendor driver.

## Acceptance criteria

- Kernel unit tests pin: request validation, key/baseUrl loud failure, the documented vendor body, every documented URL/task-id spelling, poll flow with transient failures, attachment-reference encoding, parallel variants, per-slot retries, persistence failure isolation, soft cancel (in-flight completes; unstarted slots block), hard abort, whole-run budget, and progress snapshots.
- Tool tests pin: schema (prompt-only required, enums), HMR disposal, execute branches, meta smallness (no `data:`), auto-references from recent session images, and generic presentations.
- A REAL Loader composition boots the tool against the loopback MONO_IMAGE fixture server and commits real durable attachments (`loader.spec.ts`).
- A keyless ACP snapshot scenario (`image-generation`) replays the tool call against the fixture; the fixed 1×1 PNG's sha256 pins the committed attachment id in `tool/result.meta`.
- The toolview renders every row state, the retryable gallery, the lightbox, the download, and the failed-slot list; malformed meta degrades to the bare row.
- `pnpm run build`, `pnpm run test:gui`, and the tool-catalog/translation/doc gates stay green for the two host packages and the client package.

## Risks

- **Vendor-contract drift**: the kernel mirrors Workbench's `runSingleImageGeneration` field spellings (`results[0].url`, `id`/`task_id`/`data.id`). A vendor change breaks both consumers at once — which is the point of one kernel, but the coupling is now explicit.
- **Foreground tool duration**: a slow vendor holds one tool call for up to `timeoutMs`; the registry's timeout policy is the only guard. The chat surface shows no intermediate progress (the toolview renders only settled results).
- **`ImageLightbox` relocation**: moving the component into `ui-primitives` widens the baseline library's surface; its focus-restore contract now has every gallery consumer as dependents.
- **Pending slices**: the Image2 mode (Remote, events, history, composer UI) is designed but not implemented here; the Agent Note stays `proposed` until those land and the note moves to `implemented/`.
