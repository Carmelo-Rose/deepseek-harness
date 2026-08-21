# Agent Note: image_to_prompt continues the turn so the dialog can reply

Status: implemented

English | [中文](2026-08-21-image-to-prompt-dialog-reply.zh.md)

## Problem

A successful `image_to_prompt` call concluded the physical turn at the tool result, so the session chat model never spoke after the vision completion. Web testers saw a settled tool card and no assistant bubble. The reverse-engineered prompt lived only in the card OUT. The requested product output is that prompt as ordinary dialog text.

The hard stop came from [the Ark defaults note](../feature/2026-08-21-image-to-prompt-ark-defaults.md), whose post-success turn-stop clause this note supersedes. The live-mux size leak remains owned by [the omit-data-url note](2026-08-21-image-to-prompt-omit-data-url-meta.md).

## Decision

`packages/media/tool-image-to-prompt` does not call `exec.concludeTurn()` on success. After `tool/result`, the agent loop issues the ordinary follow-up request to the session chat model. The tool description tells the model to output the returned prompt as the final reply without rewriting it. The generic result card still shows the prompt. A thrown vision failure stays `isError` and also does not conclude the turn.

## Alternatives considered

- **Keep `concludeTurn()` and treat the tool card as the only user-visible result.** Rejected: testers cannot see the prompt in the dialog, which is the requested product output.
- **Defer a wrap-up user message the way `tool-goal` does.** Rejected: the reverse-prompt result is already the text the user should see; the tool description plus one ordinary model step is enough, and a plugin-sourced instruction would add a second user-looking message.
- **Copy the prompt into an assistant session event from the tool.** Rejected: that would invent a model-visible message the session chat model did not produce, breaking model-visible reconstruction for the follow-up request.

## Consequences

A successful reverse-prompt costs one extra session-model request. The Web dialog shows an assistant bubble after the tool card. The model may still paraphrase despite the description; the card OUT remains the canonical prompt.

## Testing

Package unit tests pin successful results as not `concludesTurn`. The ACP `vision` snapshot already records a step-2 assistant message after `tool/result`.
