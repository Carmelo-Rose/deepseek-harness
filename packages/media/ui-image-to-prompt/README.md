---
description: "Browser composer chip for image_to_prompt: it prepares a reverse-prompt request for an attached image in the dsh-web-app conversation input."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-image-to-prompt

English | [中文](README.zh.md)

## Summary

The image-to-prompt chip gives Web users a quick path from an attached image to the `image_to_prompt` tool. Selecting **Reverse prompt** writes a ready-to-send request into the composer, opens the composer's file picker, and keeps this tool selected; the user picks an image and sends as usual. The chip does not submit a message or call a vendor itself. Compose it with `@deepseek-ai/dsh-tool-image-to-prompt` in a Web client that provides the conversation tool row. No runtime invariant companion is published; the package owns one disposable browser slot registration and no Host event or mutable data relation.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the Host tool and this browser package in the same Web composition; `dsh-web-app` does this by default.

While this chip holds focus, Send records `image_to_prompt` as the prompt tool feature, enabling its registered Host tool for that turn; an unavailable Host feature rejects visibly. Switching or exiting clears this declaration for later sends. For ordinary unfocused non-subagent Sends, this plugin also registers a fallback resolver through `registerPromptToolFeatureResolver`: when the message includes an image attachment or an explicit image URL (`data:image/` or an image-extension `http(s)` URL) and the prose explicitly asks for a reverse-engineered prompt, Send automatically supplies `image_to_prompt` without taking chip focus, while ambiguous or image-free chats remain ordinary. With both image and video sources, a request that names only one medium can only be claimed by its matching resolver. If both registered resolvers claim the request, Send falls back to ordinary chat. Slot declaration removal and plugin unload release any session focus still held by this entry, remove its fallback resolver, and clear its feature; a session that has since switched to another entry keeps that entry's focus and feature.

### When to choose it

Choose this package when a Web composition exposes `image_to_prompt` and should offer an explicit composer shortcut. The chip only prepares the user message, so a composition without the Host tool must omit it rather than present an action that cannot complete.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The client entry registers locale dictionaries and one `conversation.input.left` list item. The idle segment writes its localized reverse-prompt request through `inputActions.setDraft()`, sets the shared composer tool focus, and calls the tool row's `pickAttachments()` owner prop so the composer's own file picker opens inside the click gesture. Focused presentation uses the shared `ModeChip` switch and exit controls. Cancelling the file picker leaves the mode and its drafted request in place. Exiting clears the draft through `inputActions.setDraft('')` only while it still equals that request exactly, so an abandoned request does not survive in the persisted Conversation draft and edited text is left alone. Exiting also removes the images its own picker added, through the `remove()` that `pickAttachments()` reports, if they are still in the composer; attachments the user added another way stay. Beyond those picked ids the chip keeps no state of its own and submits no message.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`image_to_prompt` tool](../tool-image-to-prompt/README.md) — the model-facing schema and vision request
- [Web client slots](../../../docs/subsystems/slots.md) — the `conversation.input.left` extension point
- [Web client architecture](../../../docs/subsystems/web-client.md) — browser plugin composition and data ownership

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the user request it prepares and the `image_to_prompt` tool that owns the model-facing schema and result.

#### KV Cache effect

Send appends the user request and makes this feature's tools visible for the turn. Providers that record tool changes may append their additions and, in a later request after the turn ends, removals; prefix reuse follows the [tool runtime](../../core/tools/README.md#model-experience) and [provider's tool conversation mode](../../llm/llm/README.md#model-experience).

## Known Limitations and Deferred Work

- **Attachment remains a user action**: the chip opens the composer's file picker but cannot choose the file; users still pick an image before sending so the tool can use the latest session attachment. A composer that refuses attachments (subagent seat, locked bar) opens no picker.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`ctx.conversation.toolFocus` owns whether this chip is selected. Keep the draft and every other user-visible string in `src/client/locales.ts`; users can edit the localized draft before submission.

</details>
