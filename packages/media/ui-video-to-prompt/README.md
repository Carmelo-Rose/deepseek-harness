---
description: "Browser composer chip for video_to_prompt: it prepares a reverse-video request in the dsh-web-app conversation input, where the user pastes a video link or local path."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

English | [中文](README.zh.md)

## Summary

The video-to-prompt chip gives Web users a quick path to the `video_to_prompt` tool. Selecting **Reverse video** writes a ready-to-send request into the composer — ending at "video link or local path:" so the caret sits where the source goes — and keeps this tool selected; the user types or pastes the link, then sends as usual. Unlike its image twin the chip never opens the composer's file picker: the attachment layer admits only images and plain text, so a video can only arrive as text. The chip does not submit a message or call a vendor itself. Compose it with `@deepseek-ai/dsh-tool-video-to-prompt` in a Web client that provides the conversation tool row. No runtime invariant companion is published; the package owns one disposable browser slot registration and no Host event or mutable data relation.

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

### When to choose it

Choose this package when a Web composition exposes `video_to_prompt` and should offer an explicit composer shortcut. The chip only prepares the user message, so a composition without the Host tool must omit it rather than present an action that cannot complete.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The client entry registers locale dictionaries and one `conversation.input.left` list item at order 51, immediately after the image chip. The idle segment writes its localized request through `inputActions.setDraft()` and sets the shared composer tool focus. It deliberately does not call the tool row's `pickAttachments()` owner prop — the composer cannot admit a video file, so opening a picker would present a dead end. Focused presentation uses the shared `ModeChip` switch and exit controls; no state is persisted and no message is submitted.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`video_to_prompt` tool](../tool-video-to-prompt/README.md) — the model-facing schema, the omni request, and the inline size ceiling
- [`ui-image-to-prompt`](../ui-image-to-prompt/README.md) — the image twin, which does open the file picker
- [Web client slots](../../../docs/subsystems/slots.md) — the `conversation.input.left` extension point
- [Web client architecture](../../../docs/subsystems/web-client.md) — browser plugin composition and data ownership

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the ordinary composer draft that the user may send; `dsh-tool-video-to-prompt` owns the tool schema and result.

#### KV Cache effect

None until the user sends the draft, at which point the ordinary user message appends to the request history.

## Known Limitations and Deferred Work

- **The video source is typed, not attached**: the chip drafts the request but the user must supply the link or path themselves, because `intake-files.ts` admits only images and plain text. Admitting video would mean widening attachment intake, the queue dock, and the wire protocol — a separate change. Until then this chip is one gesture shorter than the image chip is.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`ctx.conversation.toolFocus` owns whether this chip is selected. Keep the draft and every other user-visible string in `src/client/locales.ts`; users can edit the localized draft before submission. The draft intentionally ends with a trailing separator so the typed source reads as a continuation of the sentence.

If composer video intake ever lands, this chip gains a `pickAttachments()` call and its spec's "never opens the file picker" assertion is the one to revisit.

</details>
