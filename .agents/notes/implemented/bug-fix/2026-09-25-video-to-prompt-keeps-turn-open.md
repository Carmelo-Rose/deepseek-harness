# Agent Note: Video reverse-prompt leaves the turn to the session model

Status: implemented

English | [中文](2026-09-25-video-to-prompt-keeps-turn-open.zh.md)

## Problem

A successful `video_to_prompt` call ended with no assistant reply. The shipped decision in [the archived note](../../archived/bug-fix/2026-09-18-video-to-prompt-conclude-turn.md) called `exec.concludeTurn()` after the vendor answer arrived, which stopped the follow-up session-model request the loop would otherwise make. That removed both the duplicated restatement it targeted — the archived note measured one reprint at 652 output tokens — and every reply the user would otherwise have seen. Only the Web card remained.

## Decision

`packages/media/tool-video-to-prompt` returns the rendered analysis and lets the agent loop continue. The tool description states that the shot table, summary, and reusable prompt are already shown in the card, and asks the session model for one sentence (shot count, a one-line style summary) without restating those parts. The failure instruction is unchanged: relay the error and stop rather than reaching for `web_fetch` or a shell. `image_to_prompt` is unchanged.

## Alternatives considered

- **Keep `exec.concludeTurn()`.** Rejected. The stop also suppresses the assistant turn, so a successful call answers nothing. The duplicate restatement was a cost, and an unanswered request is a larger one.
- **Emit the one-sentence reply from the tool.** Rejected for the same reason as [image_to_prompt's dialog reply](2026-08-21-image-to-prompt-dialog-reply.md): it would invent a model-visible message the session chat model did not produce.
- **Stub `render` to a one-line summary so the follow-up has nothing to reprint.** Rejected for the reason the archived note already gave: it hides the breakdown from a later user turn.

## Consequences

A successful video reverse-prompt spends one session-model request again, and the duplicate restatement is governed by the description rather than enforced. The card is unchanged, so the visible result for the user is the structured breakdown plus one short line. Failures still reach the session model as `isError`.

## Testing

Package unit tests pin the added description sentence verbatim and assert `concludesTurn` stays unset on the success path and on a vendor failure; the Loader composition smoke reports `concludesTurn: false`. `pnpm run gen-tool-catalog` refreshes `docs/tool-catalog.md`, and `verify-archived-agent-notes` seals the superseded triplet.
