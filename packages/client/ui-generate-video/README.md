---
description: "Browser generate_video card with honest wait messaging, native video playback, durable download, and distinct stopped and failure states."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-generate-video

English | [中文](README.zh.md)

## Summary

Show `generate_video` calls as a purpose-built conversation card. Running calls set a realistic wait expectation without inventing progress; successful calls play the durable MP4 inline and keep a direct download action beside the generation settings. Stopped, failed, malformed-result, and browser playback failures remain distinct. The card reads only persisted presentation metadata and a Session-authorized attachment route.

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

Mount it after `ui-tool` in a Web composition; it registers the keyed `tool.call.toolview` entry for `generate_video`.

### When to choose it

Choose this surface wherever the model-facing video tool is available. Without it, calls remain usable through the generic tool card but lose inline playback, video-specific waiting guidance, and the direct MP4 download.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`GenerateVideoRow` derives its state from the tool call lifecycle. It defensively narrows `tool/result.meta.files[0]`, then builds `/api/session-attachment` from the current Session id and attachment id. The Host route proves that the Session log references the file before streaming it. Native `<video controls preload="metadata">` provides accessible browser playback; portrait and landscape results retain their requested aspect ratio, and download remains available after a playback error. All product copy belongs to the `generateVideo` locale namespace.

No runtime invariant companion is published. The package renders persisted Session data and owns no independently observable Host state.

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

None, as this package only presents an already persisted tool result in the browser.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No live percentage**: the tool lifecycle does not publish vendor progress, so the card shows an indeterminate wait state.
- **No dedicated composer mode**: generation settings remain model-driven in this slice; the card concentrates on result confidence and recovery.
- **No custom timeline**: playback uses the browser's native controls rather than owning codec, caption, or frame-scrubbing behavior.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Keep the metadata parser defensive: the value crosses the Session wire. Do not fall back to vendor URLs or guessed attachment ids.

</details>
