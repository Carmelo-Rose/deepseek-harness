---
description: "Browser composer chip for video_to_prompt: it offers the two video intakes — paste a share link or choose a local file — a viewpoint menu, and prepares the matching request in the dsh-web-app conversation input."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

English | [中文](README.zh.md)

## Summary


Give Web users a one-click path from a video to `video_to_prompt`. Selecting **Reverse video** takes the tool row and opens a source menu, because only the user knows whether they hold a public link or a file. **Choose a local file** opens the composer's picker inside that click, so the model receives an execution-world path. **Paste a share link** keeps only the address out of share text and writes it as `videoUrl`. A second menu names the video's kind, appending one sentence the model reads as `view`. Either way the user sends as usual; the chip calls no vendor.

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

While this chip holds focus, Send records `video_to_prompt` as the prompt tool feature, enabling its registered Host tool for that turn; an unavailable Host feature rejects visibly. Switching or exiting clears this declaration for later sends. Slot declaration removal and plugin unload release any session focus still held by this entry and clear its feature; a session that has since switched to another entry keeps that entry's focus and feature.

### When to choose it

Choose this package when a Web composition exposes `video_to_prompt` and should offer an explicit composer shortcut. The chip only prepares the user message, so a composition without the Host tool must omit it rather than present an action that cannot complete.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The client entry registers locale dictionaries and one `conversation.input.left` list item at order 51, immediately after the image chip. The idle segment only takes the shared composer tool focus and opens the source menu — it deliberately writes no draft and opens no dialog, so a user with a link is never interrupted by a picker. The focused chip is a `ModeChip` whose target segment anchors that menu: the file row calls the tool row's `pickAttachments()` owner prop inside the click gesture the dialog needs, and the link row replaces the rows with a paste field whose text passes through `extractShareUrl()` before `inputActions.setDraft()` writes the request. The chosen source stays on the chip so it can be changed without leaving the mode. A second target segment anchors a viewpoint menu — general, commerce voiceover, product showcase, narrative, tutorial — whose row ids are the tool's own `view` enum values, so matching never reads localized text. Picking one appends that viewpoint's sentence to the drafted request and shows the choice on the segment; the chip recomposes from the source text rather than appending twice, keeps a choice made before any source for the source pick that follows, and leaves a draft the user has edited untouched. Only one of the two menus is open at a time, and exiting forgets the viewpoint with the rest of the chip's state. Cancelling the file picker leaves the mode and its drafted request in place. The chip remembers the exact request it last wrote, file or link copy. Exiting clears the draft through `inputActions.setDraft('')` only while the draft still equals that request exactly, so an abandoned request does not survive in the persisted Conversation draft and edited text is left alone. Exiting also removes the videos its own file row added, through the `remove()` that `pickAttachments()` reports, if they are still in the composer; attachments the user added another way stay. The chip keeps no state of its own beyond the mounted view and submits no message.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`video_to_prompt` tool](../tool-video-to-prompt/README.md) — the model-facing schema, the omni request, and the inline size ceiling
- [`ui-image-to-prompt`](../ui-image-to-prompt/README.md) — the image twin this chip mirrors
- [Web client slots](../../../docs/subsystems/slots.md) — the `conversation.input.left` extension point
- [Web client architecture](../../../docs/subsystems/web-client.md) — browser plugin composition and data ownership

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the user request it prepares and the `video_to_prompt` tool that owns the model-facing schema and result.

#### KV Cache effect

Send appends the user request and makes this feature's tools visible for the turn. Providers that record tool changes may append their additions and, in a later request after the turn ends, removals; prefix reuse follows the [tool runtime](../../core/tools/README.md#model-experience) and [provider's tool conversation mode](../../llm/llm/README.md#model-experience).

## Known Limitations and Deferred Work

- **Attachment remains a user action**: the file row opens the composer's picker but cannot choose the file; users still pick the video before sending. A composer that refuses attachments (subagent seat, locked bar) opens no picker.
- **The link row only extracts an address**: it takes the first http(s) URL out of the pasted text and does not check that it resolves. Whether a share link can be turned into video bytes is the `video_to_prompt` tool's answer, reported as that call's error.
- **Inline size ceiling still applies**: attaching succeeds for any size the upload accepts, but `video_to_prompt` inlines the file as base64 and fails above its `maxInlineBase64Bytes` (10 MiB encoded, so roughly 7 MiB of video). A larger video needs a public link until an upload seam lands — see the [tool README](../tool-video-to-prompt/README.md#known-limitations-and-deferred-work).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`ctx.conversation.toolFocus` owns whether this chip is selected. Keep the draft and every other user-visible string in `src/client/locales.ts`; users can edit the localized draft before submission.

Note that `intake-files.ts` exports a `classifyFiles` helper that would reject video, but nothing calls it: the live intake is `ConversationService.createDrafts`, which turns every non-image file into an uploading `kind: 'file'` draft. Read the live path, not that helper, before concluding what the composer admits.

No runtime invariant companion is published; the package owns one disposable browser slot registration and no Host event or mutable data relation.

</details>
