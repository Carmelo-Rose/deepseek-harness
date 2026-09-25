# Agent Note: Video reverse-prompt concludes the turn at the tool card

Status: implemented
Archived: 2026-09-25

English | [中文](2026-09-18-video-to-prompt-conclude-turn.zh.md)

## Problem

A successful `video_to_prompt` call left the agent loop running. The tool description asked the session model for one short sentence rather than a restatement, because the Web card already presents the shot table, summary, and reusable prompt. That line is a prompt, not enforcement: on `session-a87b9ae3-c7e0-4efe-abaa-be45df8184b1`, `doubao-seed-evolving` spent a second step rewriting the full bilingual breakdown (652 output tokens) under the structured card.

`render` still hands the complete vendor answer to the next request, and the user's ask names 拉片 and 提示词, so the follow-up has both the raw text and a reason to reprint it.

## Decision

`packages/media/tool-video-to-prompt` calls `exec.concludeTurn()` after a successful vendor completion. The structured card is the user-visible result for that turn. A thrown failure stays `isError` and does not conclude, so the session model can relay the error. The tool description drops the "one short sentence" instruction because success has no follow-up step; the failure-relay sentence stays.

The rendered analysis remains in the session log, so a later user turn can still read it.

## Alternatives considered

- **Keep the follow-up and strengthen the description, or stub `render` to a one-line summary.** Rejected. Prompt filtering is not enforcement, and the recorded session already ignored the existing sentence while the full analysis was still in context. Stubbing `render` would also hide the breakdown from a later follow-up turn.
- **Keep one extra session-model request for a genuine one-sentence wrap-up.** Rejected. The card already shows shot count and style; that extra request is what produced the duplicate.
- **Copy the analysis into an assistant session event from the tool.** Rejected for the same reason as [image_to_prompt's dialog reply](2026-08-21-image-to-prompt-dialog-reply.md): it would invent a model-visible message the session chat model did not produce.
- **Conclude `image_to_prompt` the same way.** Rejected. Image reverse-prompt still needs the fenced assistant reply for copy ([dialog reply](2026-08-21-image-to-prompt-dialog-reply.md), [reusable output](../feature/2026-09-06-image-to-prompt-reusable-output.md)). The video card already carries copy on the structured modules.

## Consequences

A successful video reverse-prompt costs no extra session-model request. The Web dialog shows the structured card and no restatement bubble. Failures still reach the session model. `image_to_prompt` is unchanged.

## Testing

Package unit tests pin a successful result as `concludesTurn: true`, a vendor failure as unset, and a description that no longer asks for a follow-up sentence. The Loader composition smoke reports `concludesTurn: true` on the assembled success path. `doc-sync` regenerates the tool catalog from the new description.
