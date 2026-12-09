---
description: "Video generation controls, editable reverse-prompt handoff, and durable playback and download cards."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-generate-video

English | [中文](README.zh.md)

## Summary

Choose MiniMax H3 or Wan 3.0 in one video composer entry, set output parameters, attach materials, and send without a chat-model turn. Wan supports a reference MP4 with optional product or person images. Both models have a fifteen-second maximum; H3 at 1080p is limited to ten seconds. Results play inline and remain downloadable. Previous requests can be brought back for editing before another explicit submission.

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

Mount it with `ui-tool`, the conversation service, and Session Controller in a Web composition that provides the `videoGeneration` Remote and client resources. The default Web bundle includes these entries.

Choose **Generate video**. One chip switches the model, opens the output menu for aspect ratio, resolution, and duration, and attaches images with the paperclip. New drafts use `9:16`. Choosing a model applies immediately: an incompatible ratio, resolution, or duration moves to that model's supported value, and draft materials stay. If the model list cannot load or no model is configured, the entry blocks submission and offers a reload. With the Baoluo remake extension loaded, open **Generate video** and select **Video remake** to choose a replacement mode or return to the generation draft.

While video generation is active, attached files sit above the description. `@` lists attached MP4 files, and choosing one sends that file as the Wan reference video. One MP4 added with the paperclip is sent the same way. The reference starts at 0 seconds and does not request its soundtrack. Reference images can accompany it. Upload and generation failures retain the draft. Only Send starts a new generation.

**Generate video from this prompt** brings the reusable video-reverse prompt into the composer without submitting it. **Edit again** restores a completed, failed, or stopped call's prompt and supported output settings; images must be attached again and audio links reviewed. Leaving the mode preserves the draft. Send captures its selected mode; exiting before delivery rejects and restores the request, while later activation cannot claim an earlier chat or reverse-prompt Send. Only Send admits a new generation request. Withdrawing the input slot or unloading the plugin releases only video-generation focus. Captured requests still fail after withdrawal; a new ordinary Send can proceed, and another tool’s newer focus remains intact.

### When to choose it

Choose this package for direct video generation from the composer and playback of videos generated through ordinary chat. Composer requests need only the video-provider credential and hide the chat-model selector; ordinary chat tool calls also need a configured chat model.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The video Chat node reconstructs direct jobs from logged checkpoints and ordinary `generate_video` calls from tool events. Its card occupies the Session timeline outside folded Turn-process details, preserving playback after refresh or model completion. `GenerateVideoRow` validates the durable file metadata, then builds `/api/session-attachment` from the current Session id and attachment id. The Host route verifies that the Session log references the file before streaming it. Native video controls preserve the requested aspect ratio, and download remains available after playback failure. All product copy belongs to `generateVideo`.

The composer submits selected parameters and images through the video Remote; the Host admits attachments and records job checkpoints without creating a model Turn or chat message. The settings store is Session-scoped and survives entry remounts within the retained Session; it is not saved across page reloads. No runtime invariant companion is published because the UI owns no independently observable Host state.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`generate_video` tool](../../media/tool-generate-video/README.md) — model schema, vendor polling, and MP4 persistence
- [Session Controller](../../api/session-controller/README.md#session-media-references) — attachment authorization and streaming
- [Tool UI](../ui-tool/README.md) — keyed toolview composition

-----

<a id="model-experience"></a>
## Model Experience

None, as direct composer jobs and their result cards do not enter model messages or call the chat model.

#### KV Cache effect

Direct generation does not modify the model's request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No live percentage**: the tool lifecycle does not publish vendor progress, so the card shows an indeterminate wait state.
- **Provider cancellation**: stopping cancels local waiting and download, but cannot cancel the provider task or guarantee a refund. Browser navigation does not stop a running job; a Host restart marks unfinished jobs stopped when the Session is restored and does not resubmit them. Ordinary chat tool calls keep their model Turn waiting until completion.
- **No custom timeline**: playback uses the browser's native controls rather than owning codec, caption, or frame-scrubbing behavior.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Keep the metadata parser defensive: the value crosses the Session wire. Do not fall back to vendor URLs or guessed attachment ids.

</details>
