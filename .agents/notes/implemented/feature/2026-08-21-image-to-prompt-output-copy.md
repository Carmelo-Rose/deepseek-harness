# Agent Note: Image-to-prompt output copy

Status: implemented

English | [中文](2026-08-21-image-to-prompt-output-copy.zh.md)

## Problem

The `image_to_prompt` result is available in the generic tool card's `OUT` section, but the card has no action for copying that prompt. The assistant footer copies the whole final reply, which can include the prompt heading and other prose.

## Decision

`packages/client/ui-tool` registers a keyed `image_to_prompt` view. The view composes the shared `ToolRow` and supplies an optional output action only for a successful non-empty result. The action writes the flattened tool result text through the existing `writeClipboard` helper and reports the existing localized copy success state.

`ToolRow` keeps output actions optional. Generic rows do not receive one, so their output presentation and the global assistant-message copy action remain unchanged. Running and failed `image_to_prompt` calls do not expose the action.

## Alternatives considered

- **Add copy to every generic `OUT` section:** Rejected because unrelated tools would gain an action whose meaning and preferred copied representation may differ.
- **Attach the action to the assistant Markdown paragraph:** Rejected because the assistant message does not carry a durable link to the originating tool, while the tool result is the canonical prompt text.
- **Branch on `toolName` inside `ToolRow`:** Rejected because tool-specific routing belongs in the keyed view; the shared row only accepts an optional action.

## Consequences

Users expand the `image_to_prompt` card and copy the exact successful tool result from its `OUT` section. The action is isolated to that tool and does not alter model requests, session events, or other message and tool views. Component and assembled UI tests cover successful copy, clipboard refusal, running and failed calls, and keyed registration.
