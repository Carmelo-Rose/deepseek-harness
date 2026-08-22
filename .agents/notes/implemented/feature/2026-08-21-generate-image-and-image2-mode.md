# Agent Note: Generate Image and the Image2 mode

Status: implemented

English | [中文](2026-08-21-generate-image-and-image2-mode.zh.md)

## Problem

Workbench ships an Image2 组图器 over the MONO_IMAGE vendor (`POST /v1/api/generate`, poll `/v1/api/result`, model `gpt-image-2`, variants 1/2/4/6, at most 6 reference images, per-slot retries with soft stop). dsh needs the same capability without forking the web ChatView: a chat tool the model can call, plus a dedicated composer mode that bypasses the agent loop entirely. The migration must reuse the vendor contract exactly and land on dsh's composition rules — optional plugins, no advertising in the keyless default composition, vendor calls on the Host, Web composing through slots instead of forks.

Two consumers need one vendor face: the model-facing `generate_image` tool and the Image2 UI mode. A per-consumer vendor copy would duplicate endpoint configuration and diverge on retry/cancel semantics.

## Decision

Four packages, one vendor:

- `packages/media/image-generation` — `ctx.imageGeneration`: the kernel. Validates one request (prompt 1..8000, aspect-ratio union, variants union, at most 6 references as http(s)/data URLs or admitted attachments), expands variants into parallel slots, drives the vendor with per-slot attempts (`maxAttempts`, default 3), polls every `pollIntervalMs` under the upstream-fixed 120s per-attempt budget, commits each result through `ctx.attachments.saveImage` with its own persistence retry, and enforces a whole-run `timeoutMs`. Not split into a Service Definition/Provider/Consumer trio: there is exactly one provider, and a second provider promotes the split.
- `packages/media/tool-generate-image` — the `generate_image` tool over the kernel. Vendor endpoint configuration lives on the kernel service (one config surface); the tool owns only its `timeoutMs` (default 180000, sized for parallel slots plus retries).
- `packages/media/image2-mode` — `ctx.image2` Typert Remote (`super(ctx, 'image2')`): `generate` waits for the kernel `result`; progress is ignorable `image2/job-start|progress|end` session events carrying a branded `jobId` plus a whole-run snapshot checkpoint; `cancel` is soft (unstarted slots block; in-flight vendor requests are not aborted); `list` / `setFavorite` / `delete` persist workspace-level history in the `image2_history` storage-domain, not a Session projection and not `ui-jobs`. Client code reaches this package only through `@deepseek-ai/dsh-api-remotes/client`. Results stay out of model context. `SESSION_FORMAT_VERSION` is not bumped. The first kernel `onUpdate` is recorded as start so the opening snapshot already has a model id; a missing API key fails before any event. `Session.append` accepts `{ ignorable: true }`; this package is the first writer of that envelope.
- `packages/client/ui-image2` — the keyed `generate_image` toolview (gallery, lightbox, download) plus a nested composer plugin that injects `remote.image2`, so a Host without Image2 still shows the toolview. The chip sits on `conversation.input.left`; the dock on `conversation.input.dock` (six client-compiled templates, UI default aspect `9:16`, variant count, history). Mode state is a per-session `defineStore` persisted as `dsh.image2.mode` (no `?mode=`). `conversation.input.attachments` is a selector chain: Image2 occupies it when `owner.presentation.kind` is `structured` (exactly two slots); otherwise the default rail (at most 6). Send is an optional session-scoped hub interceptor that calls `remote.image2.generate` instead of the agent prompt. The `image2-job` Conversation Node replays checkpoints (progress uses `publication: 'animation-frame'`). History reuse fills the store and composer attachments without auto-send; “use this prompt to generate” occupies `tool.call.imagePrompt.actions` in `ui-tool` and writes only the draft text.

Composition: none of these packages enter `dsh-base`; they enter `dsh-web-app`, where a missing `MONO_IMAGE_BASE_URL`/`MONO_IMAGE_API_KEY` loads successfully and the first call fails loud. ACP/CLI mounts the kernel and tool through an overlay that must restate the `acp-agent` config pinning `deepseek-v4-flash` (see `examples/acp-agent/image-generation.cordis.snapshot.yml`), otherwise the shared `text-turn` prompt is overwritten to pro.

Design decisions:

- **Honest session events, never a forged tool stream.** Workbench's chat mode answers with a synthetic `image2Response` tool call that never ran. dsh records real events: the tool path rides the registry-owned `tool/call`/`tool/result` pair; the Image2 path writes `image2/job-*` events instead of impersonating the tool pipeline.
- **No image block in the model-visible render.** The tool result renders a text summary (counts, sizes, failure reasons) only. Committed images ride the session as attachments — an image block would follow every later request of the session and poison non-vision routes (the 2000px dimension admission note). The canonical value and `presentationMeta` carry attachment references (`attachmentId`, `mediaType`, `width`, `height`, `bytes`) — never `data:` URLs.
- **Templates never enter the tool schema.** Image2 templates compile to prompt text plus reference images in the UI; `templateId` stays out of the model-facing surface, so the kernel request is identical for the tool and the mode. Static assets are CSS swatches, not bundled reference binaries.
- **Foreground tool execution.** `execute()` awaits every slot: the model must narrate outcomes. Partial failure is still a success-shaped value (images plus `failedSlots` with reasons); only kernel request validation and an unconfigured vendor are `isError`.
- **Soft cancellation.** `cancel()` blocks the next attempt or unstarted slot; an in-flight vendor request runs to completion because it is likely already billable. The caller's `AbortSignal` hard-aborts and rejects the run. A transient result-poll failure keeps polling instead of re-submitting generate (never burn a billed attempt on a poll blip). Image2 `cancel` on a missing live job returns `{ cancelled: false }`.
- **Intentional default asymmetry.** The tool defaults `aspectRatio` to `1:1` (Workbench tool contract); the Image2 UI defaults to `9:16` (Workbench 组图器). Consumers own defaulting; the kernel requires explicit values.
- **`bytes` on the canonical image entries.** The UI needs a complete `ImageAttachmentRef` to resolve display images through the conversation service, and `bytes` is the one missing small fact. The model seeing exact file size is a benefit, not a leak.
- **The gallery lives outside ui-tool.** `ui-image2` registers the keyed `tool.call.toolview` (the `image_to_prompt` keyed pattern) with its own row chrome; `ui-tool` stays generic. Cross-plugin value imports are forbidden, so `ImageLightbox` lives in `ui-primitives`, and `IConversation` exposes `resolveImage(sessionId, attachment)` as the sanctioned image-resolution route. Reverse-prompt handoff is a list slot on `ImagePromptRow`, not a value import of that row.
- **No ChatView fork and no composer takeover.** Image2 registers seats, a chain selector that is a pure function of `owner.presentation`, and a hub submit interceptor. The whole `ui-image2` plugin does not inject `remote.image2`; only the nested composer plugin does.

Out of scope for Image2 (still not shipped there): product-set generation (a separate experimental Host kernel is proposed in the [product-pipeline kernel note](../../proposed/feature/2026-08-22-product-pipeline-kernel.md)), subject library / `@主体`, seed/negative, `templateId` on the tool schema, forged `tool/call`, a new `card: 'image'`.

## Alternatives considered

- **Vendor calls inside the tool (the `image_to_prompt` shape)**: rejected — the Image2 mode needs the same vendor face without the tool registry, so the kernel is a service both consumers share; the reverse-promotion tool keeps its own inline vendor call because it has exactly one consumer today.
- **Splitting the kernel into a Service Definition / Provider / Consumer trio now**: rejected — one vendor exists; the shell-seam split is the promotion path when a second provider arrives, not a precondition.
- **A streaming chat tool (progress via tool events)**: rejected for v1 — the registry settles one result per call; the Image2 mode owns live progress through `image2/job-*` events instead, so the chat tool stays a single foreground outcome.
- **Resizing oversized results at admission**: rejected — the attachment admission policy is the authority; a silent resize behind it would move the policy boundary into the vendor driver.
- **HTTP polling from the Web client / forging `tool/call` for the composer / a `?mode=` URL / forking ChatView**: rejected — generate is a long Remote that waits for `result`; progress is the session event stream; composer mode is a persisted client store plus interceptor.
- **History as a Session projection or `ui-jobs`**: rejected — Image2 history is workspace-scoped and Host-owned, independent of any one Session's lifetime.

## Consequences

One kernel means vendor-contract drift (`results[0].url`, `id`/`task_id`/`data.id`) breaks both consumers at once. A slow vendor holds one foreground tool call for up to `timeoutMs` with no intermediate toolview progress. Moving `ImageLightbox` into `ui-primitives` makes every gallery a dependent of its focus-restore behavior. Image2 job results never enter a model request, so later turns cannot “see” those images unless the user re-attaches them. History rows survive Session deletion. A hard `AbortSignal` after start can leave start/progress without `image2/job-end`; the Image2 UI uses soft cancel. `ignorable: true` lets first-party readers skip Image2 events they do not type, and does not bump `SESSION_FORMAT_VERSION`.
