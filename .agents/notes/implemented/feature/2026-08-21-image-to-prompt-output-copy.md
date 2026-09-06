# Agent Note: Image-to-prompt output copy

Status: implemented

English | [中文](2026-08-21-image-to-prompt-output-copy.zh.md)

## Problem

The `image_to_prompt` result is available in the generic tool card's `OUT` section, but the card has no action for copying that prompt. The assistant footer copies the whole final reply, which can include the prompt heading and other prose.

## Decision

`packages/client/ui-tool` registers a keyed `image_to_prompt` view. The view composes the shared `ToolRow` and, for a successful non-empty result, renders a copy action in a bar pinned under the row. The action writes the flattened tool result text through the existing `writeClipboard` helper and reports the existing localized copy success state.

Generic rows carry no such action, so their output presentation and the global assistant-message copy action are unchanged. Running and failed `image_to_prompt` calls show no action. The same pinned bar seats the `用它生图` Image2 handoff — see [Reusable image-to-prompt output](2026-09-06-image-to-prompt-reusable-output.md).

## Alternatives considered

- **Add copy to every generic `OUT` section:** Rejected because unrelated tools would gain an action whose meaning and preferred copied representation may differ.
- **Attach the action to the assistant Markdown paragraph:** Rejected because the assistant message does not carry a durable link to the originating tool, while the tool result is the canonical prompt text.
- **Branch on `toolName` inside `ToolRow`:** Rejected because tool-specific routing belongs in the keyed view; the shared row stays generic.

## Consequences

Users copy the exact successful tool result from the action bar pinned under the `image_to_prompt` row. The action is isolated to that tool and does not alter model requests, session events, or other message and tool views. Component and assembled UI tests cover successful copy, clipboard refusal, running and failed calls, and keyed registration.
