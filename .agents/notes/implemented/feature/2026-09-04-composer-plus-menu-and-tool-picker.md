# Agent Note: Composer plus menu owns attachment intake, tool entries can open it

Status: implemented

English | [中文](2026-09-04-composer-plus-menu-and-tool-picker.zh.md)

## Problem

The composer tool row carried two adjacent buttons: a plus that opened the command menu and a paperclip that opened the file picker. Two single-purpose buttons occupy the row that composer-mode chips also compete for, and the row is the first thing a new session shows.

A composer tool whose whole purpose is one attached image had no way to ask for that image. `ui-image-to-prompt` wrote its request into the draft and then relied on the user finding the paperclip themselves, so the tool's first interaction always ended in a half-prepared message.

## Decision

The tool row opens with one plus button. Its menu carries the attachment row and the command row, each keeping the availability rule its button had: attachment intake is refused for a subagent seat, a locked bar, a busy admission, or a composition without an attachment service, and the command row is refused while the bar is locked. The plus button itself is disabled only when neither row can act.

`conversation.input.left` gains owner props (`ComposerToolOwnerProps`) whose `pickAttachments()` opens the composer's own file input. The InputBar owns that input, its accept list, and the validation and toast path behind it, so a tool entry reaches one intake rather than staging a second one. The call is a no-op under the same conditions that disable the attachment row.

`ImageToPromptChip` calls `pickAttachments()` when it takes the row, alongside writing its draft and claiming composer tool focus. The picker opens inside the click gesture the browser requires. Its draft reads `反推这张图片，生成可复用的 AI 生图提示词。`

## Alternatives considered

**Keep the standalone paperclip.** Rejected because the row is shared with composer-mode chips, and one plus already reads as "add something to this message".

**Give the chip its own hidden file input.** Rejected because the draft-attachment path — validation, image limits, upload queue, and the toast vocabulary — belongs to the InputBar; a second input would duplicate it and drift from it.

**Add the picker verb to `InputActions`.** Rejected because `InputActions` is the machine-state face shared by every consumer of the standard props, while opening a picker is a DOM affordance of the one owner that renders the input. Owner props already carry that kind of value.

**Restore the earlier `conversation.input.plus` child slot with the menu.** Rejected because no plugin registers into it today; the slot can return when a plugin needs to contribute a row.

## Consequences

The row shows one plus, and a composer tool can complete its own setup in a single click. Deployments that filled the row by ordering the paperclip against their chips lose that position; the menu order is now the owner's.

`conversation.input.left` entries receive one more owner prop, which the generated client slot catalog now documents. Existing entries that ignore it are unaffected.

`packages/client/ui-conversation/tests/input-bar.client.spec.tsx` asserts the menu rows, their per-row availability, and that `pickAttachments()` opens the input and refuses while the composer is locked. `packages/media/ui-image-to-prompt/tests/image-to-prompt.client.spec.tsx` asserts the chip opens the picker when it takes the row.
