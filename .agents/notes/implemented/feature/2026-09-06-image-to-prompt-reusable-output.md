# Agent Note: Reusable image-to-prompt output

Status: implemented

English | [中文](2026-09-06-image-to-prompt-reusable-output.zh.md)

## Problem

A successful `image_to_prompt` call produces one reusable text-to-image prompt, but acting on it took extra steps. The tool description told the chat model to output the prompt verbatim as plain text, so whether the web client showed a one-click copy control depended on the model happening to fence it. The copy button and the `用它生图` Image2 handoff lived in the keyed row's expanded body ([image-to-prompt output copy](2026-08-21-image-to-prompt-output-copy.md)), so both stayed hidden until the user expanded the tool call.

## Decision

Two changes, one per package:

- `@deepseek-ai/dsh-tool-image-to-prompt`: the tool description asks the chat model to put the returned prompt in a Markdown code fence as its final reply, with the prompt text unchanged. The web client renders a copy control on every fence, so the output copy affordance no longer depends on the model's formatting choice. The fixed vision instruction is untouched — the model still receives one Chinese prompt covering subject, style, composition, lighting, tone, and lens.
- `@deepseek-ai/dsh-client-ui-tool`: `ImagePromptRow` renders its action bar — the prompt copy button, then the `tool.call.imagePrompt.actions` slot that `ui-image2` fills with `用它生图` — pinned under the row instead of inside the collapsible body. The bar shows whenever the call succeeded; a running or failed call shows nothing. The generic `ToolRow` loses its now-unused `expandedActions` prop.

## Alternatives considered

- **Fix only the fence instruction, leave copy and handoff in the expanded body:** Rejected. The fence gives a copy control but no path to Image2, and the handoff button is what the request specifically wanted in the output.
- **Promote the whole result card — prompt text and actions — out of the collapsible row:** Rejected as redundant. The fence change already puts the prompt text in the assistant reply as a copyable block, so a second always-on copy of that text would duplicate it. The pinned bar adds only the two actions.
- **A message-level action bar under the assistant reply, keyed off the turn's `image_to_prompt` result:** Rejected. It needs a new `ui-chat` message-footer slot and cross-package wiring for a result the pinned row bar already delivers, and it drops the tool result as the canonical prompt anchor that [image-to-prompt output copy](2026-08-21-image-to-prompt-output-copy.md) settled on.
- **Keep the description's "output verbatim, do not rewrite" line:** Rejected. It nudged the model toward plain-paragraph output with no copy control. The fence instruction still forbids rewriting the prompt text.

## Consequences

The reverse-prompt result is reusable straight from the output: the prompt arrives as a fenced block in the assistant reply with the client's copy control, and the tool row carries a pinned copy button plus the `用它生图` handoff with no expand. The keyed row was the only consumer of the removed `expandedActions` prop, so generic rows are unaffected. The pinned `image_to_prompt` copy from [image-to-prompt output copy](2026-08-21-image-to-prompt-output-copy.md) is the same action moved out of the expanded body; that note's isolation guarantees — no change to model requests, session events, other rows, or the assistant-message copy — still hold. The ACP `vision` tool-schema snapshot and the generated tool catalogs carry the new description text. `packages/client/ui-tool/tests/image-prompt-row.client.spec.tsx` and `assembly-surfaces.client.spec.tsx` assert the bar renders without expanding and stays absent while running or failed; `packages/media/tool-image-to-prompt/tests/tool-image-to-prompt.spec.ts` is unchanged because it does not pin the description prose. The pinned bar being hidden while a settled Turn's folded process is closed — the default — was closed later by [reverse-prompt rows outside the Turn fold](../bug-fix/2026-09-07-reverse-prompt-rows-outside-turn-fold.md).
