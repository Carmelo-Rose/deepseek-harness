---
description: "Browser composer chip for video_to_prompt: it prepares a reverse-video request and opens the composer file picker in the dsh-web-app conversation input."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

English | [中文](README.zh.md)

## Summary

The video-to-prompt chip gives Web users a quick path from a video to the `video_to_prompt` tool. Selecting **Reverse video** writes a ready-to-send request into the composer, opens the composer's file picker, and keeps this tool selected; the user picks the video and sends as usual. A picked video is a non-image draft, so the composer uploads it on pick and the LLM layer resolves the durable reference to an execution-world path — that path is what the model passes as `videoPath`. Pasting a public direct link instead still works, so the draft names both routes. The chip does not submit a message or call a vendor itself. Compose it with `@deepseek-ai/dsh-tool-video-to-prompt` in a Web client that provides the conversation tool row. No runtime invariant companion is published; the package owns one disposable browser slot registration and no Host event or mutable data relation.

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

The client entry registers locale dictionaries and one `conversation.input.left` list item at order 51, immediately after the image chip. The idle segment writes its localized request through `inputActions.setDraft()`, sets the shared composer tool focus, and calls the tool row's `pickAttachments()` owner prop so the composer's own file picker opens inside the click gesture. Focused presentation uses the shared `ModeChip` switch and exit controls; no state is persisted and no message is submitted.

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

Indirectly, through the ordinary composer draft that the user may send; `dsh-tool-video-to-prompt` owns the tool schema and result.

#### KV Cache effect

None until the user sends the draft, at which point the ordinary user message appends to the request history.

## Known Limitations and Deferred Work

- **Attachment remains a user action**: the chip opens the composer's file picker but cannot choose the file; users still pick the video before sending. A composer that refuses attachments (subagent seat, locked bar) opens no picker.
- **Inline size ceiling still applies**: attaching succeeds for any size the upload accepts, but `video_to_prompt` inlines the file as base64 and fails above its `maxInlineBase64Bytes` (10 MiB encoded, so roughly 7 MiB of video). A larger video needs a public link until an upload seam lands — see the [tool README](../tool-video-to-prompt/README.md#known-limitations-and-deferred-work).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`ctx.conversation.toolFocus` owns whether this chip is selected. Keep the draft and every other user-visible string in `src/client/locales.ts`; users can edit the localized draft before submission.

Note that `intake-files.ts` exports a `classifyFiles` helper that would reject video, but nothing calls it: the live intake is `ConversationService.createDrafts`, which turns every non-image file into an uploading `kind: 'file'` draft. Read the live path, not that helper, before concluding what the composer admits.

</details>
