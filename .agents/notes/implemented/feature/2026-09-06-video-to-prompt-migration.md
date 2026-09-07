# Agent Note: Video reverse-prompting migrated from Mono

Status: implemented

English | [中文](2026-09-06-video-to-prompt-migration.zh.md)

## Problem

dsh had no video capability at all — a repo-wide grep found no `ffmpeg`, no `video_url`, no `video/mp4`. Meanwhile a working video reverse-prompting flow already existed in Mono, a Chrome extension: hand it a video and it returns a shot-by-shot breakdown, a style summary covering both picture and sound, and a prompt ready to paste into Sora, Kling, or Jimeng. That flow lived only in a browser extension and one workbench port, so nothing in the harness could reach it.

The asset worth migrating was never the code. It was three things:

1. **`VIDEO_OMNI_PROMPT`** (Mono `src/popup/config.js`) — a bilingual three-section instruction whose wording had been validated against real short-form video.
2. **The tiered transport decision** — base64 inflates a payload by `1.37×`; under the gateway ceiling, inline it as a data URI; over it, you need object storage. A public link passes through untouched.
3. **The `video_url` content-block protocol** — OpenAI-compatible `chat/completions` with `{ type: 'video_url', video_url: { url } }` in the message content.

## Decision

Three packages, following `tool-image-to-prompt` / `ui-image-to-prompt` / the keyed `image-prompt-row` toolview as the already-gated template for exactly this shape.

- **`@deepseek-ai/dsh-tool-video-to-prompt`** registers `video_to_prompt`. Arguments are `videoUrl` **xor** `videoPath` plus an optional `focus`; zero or two sources fail before any vendor request. `VIDEO_OMNI_PROMPT` is migrated verbatim into `src/prompt.ts` as pinned model-facing text. A `videoPath` is read through the optional `ctx.fs` service (`ctx.get('fs')`, per `packages/AGENTS.md`, not a declared injection) so it inherits the sandbox policy and the `FS_TOO_LARGE` cap `readBytes` enforces at `maxLocalBytes`. The vendor call is a bare `fetch`, because `@ai-sdk/openai-compatible` has no `video_url` block in its message model. `src/parse.ts` lifts `{ shots, summary, reusablePrompt }` out of the `[CN]` half for `presentationMeta`, under explicit bounds (`MAX_SHOTS`, `MAX_CELL_CHARS`, `MAX_SECTION_CHARS`) because that value is persisted and crosses the WebSocket mux.
- **`@deepseek-ai/dsh-ui-video-to-prompt`** contributes the composer chip. It drafts the request and takes tool focus but, unlike the image twin, never calls `pickAttachments()`.
- **`@deepseek-ai/dsh-client-ui-tool`** gains the keyed `video_to_prompt` toolview. The reusable prompt's copy button and the new `tool.call.videoPrompt.actions` list slot are pinned under the row; the shot table lives inside the collapsible body, and the collapsed row advertises only shot count and total runtime.

Three scoping calls were settled before implementation:

- **Entry is URL plus local path, not composer upload.** `packages/client/ui-conversation/src/client/intake-files.ts` admits only png/jpeg/webp/gif and plain text. Admitting video means widening attachment intake, the queue dock, and the wire protocol — a different order of change.
- **Endpoint, model, and credential are all configurable, defaulting to DashScope `qwen3.5-omni-plus`.** An omni model is not a preference here: the instruction asks about BGM, voiceover, and sound effects per shot, and a picture-only model answers those cells with nothing or with invention.
- **Scope is tool plus chip plus dedicated table rendering,** delivered together rather than in slices.

## Alternatives considered

- **Extend the attachment layer so users drag a video into the composer.** Rejected for this change, not on the merits. It is the gesture the image chip has and this one lacks, but it needs `intake-files.ts` admission, attachment persistence, the queue dock, and the wire protocol to move together. Deferred; the chip's spec pins "never opens the file picker" as the assertion to revisit when it lands.
- **Migrate Mono's TOS upload branch so oversized local files still work.** Rejected. Mono signs a pre-signed URL through veFaaS and uploads to TOS; dsh has no object store, so migrating the branch means migrating the infrastructure. Instead the over-ceiling case fails loud with the size, the limit, and the instruction to host the file and pass `videoUrl`. The future shape is a `ctx.mediaUpload` Service Definition with a provider mounted only where a store exists, and `inlineLocalVideo()` is the single seam that would call it. This is recorded under the package README's `## Known Limitations and Deferred Work` as the most valuable next block.
- **Ask the model to emit JSON so the shot table needs no parsing.** Rejected. It would mean rewriting `VIDEO_OMNI_PROMPT`, and that wording is the migrated asset — its exact phrasing is what produced usable breakdowns in production. Structured output would also make a formatting drift fail the whole call. Parsing free-form text instead lets a drift cost only the table: `output.render` still hands the model the complete answer, and `shots` degrades to `[]`.
- **Route the request through the shared LLM stack.** Rejected. `@ai-sdk/openai-compatible` does not model a `video_url` content block, so this would mean extending that model for one tool's transport.
- **Pin the shot table under the row like the copy button.** Rejected. A twenty-shot table on every row would bury the conversation flow. The table is expand-only; the collapsed row carries the count and runtime instead.
- **Reuse `tool.call.imagePrompt.actions` for the video handoff.** Rejected. A child slot is declared by exactly one entry, and the two rows carry different currencies conceptually even where the payload shape matches today.

## Consequences

`video_to_prompt` is registered in the default web-app roster against `DASHSCOPE_API_KEY`; a deployment without that variable fails before the vendor request rather than at it. `ToolRow` gains one optional `videoShots` prop, deliberately excluded from the mutually-exclusive `card` chain so the table renders *above* the answer text rather than replacing it — no other row is affected. The `conversation` dictionary gains the `videoPrompt.*` keys for the table headers and the collapsed summary; `copy`/`copied` continue to come from the shared client locale. `tool.call.videoPrompt.actions` is declared and currently unfilled, reserved for the "generate a video from it" handoff that mirrors Image2's entry on the image row.

Coverage: `tool-video-to-prompt.spec.ts` pins the schema shape, the xor argument rule, both sides of the inline threshold, URL pass-through not touching the filesystem, the missing-service and `FS_TOO_LARGE` failures, the four vendor failure modes, abort pass-through, table parsing with its bounds, the drift degradation, and HMR disposal. `loader.spec.ts` boots the composition through the real app/boot path against a loopback fixture that answers 400 unless the request carries a `video_url` block under the pinned instruction, so a passing report is itself the protocol assertion. `video-prompt-row.client.spec.tsx` and `video-to-prompt.client.spec.tsx` cover the row and the chip, including that the chip does not open the file picker.
