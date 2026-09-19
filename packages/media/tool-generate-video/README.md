---
description: "The model-facing generate_video tool: generates a MiniMax H3 short video, polls asynchronous work, and persists the resulting MP4 as a durable attachment."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

English | [中文](README.zh.md)

## Summary

Give the model `generate_video`: one call turns a prompt, orientation, resolution, duration, and optional image or audio references into a MiniMax H3 video. The call waits for the vendor job, downloads the result, validates its MP4 header, and saves it through `ctx.attachments`; expiring vendor URLs never enter durable Session data. Omitted image URLs reuse up to nine recent user-attached images. This is a standalone single-purpose tool, so vendor HTTP calls live directly in `execute()` rather than behind a capability seam.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `generate_video` | `prompt` (required); `aspectRatio` (`landscape`/`portrait`, default `landscape`); `resolution` (`480p`/`768p`/`1080p`, default `768p`); `duration` (default 5 seconds); optional integer `seed`; up to 9 `referenceImageUrls`; up to 3 `referenceAudioUrls` | Submits MiniMax H3 generation, polls asynchronous jobs, downloads and validates the first MP4, and returns a durable file attachment. `1080p` accepts at most 10 seconds; other resolutions accept at most 15. Omitted image URLs reuse recent user image attachments. |

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | `https://grsai.dakka.com.cn/v1/api/generate` | Complete generation endpoint. |
| `resultUrl` | `https://grsai.dakka.com.cn/v1/api/result` | Complete asynchronous-result endpoint. |
| `apiKey` | unset | Literal API key; overrides `apiKeyEnv`. |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | API-key environment variable, shared with image generation by default. |
| `model` | `minimax-h3` | Vendor model id. |
| `replyType` | `async` | `async` polling or vendor `json` response mode. |
| `timeoutMs` | `1200000` | Whole call budget. |
| `pollIntervalMs` | `5000` | Delay between result reads. |
| `maxVideoBytes` | `536870912` | Maximum MP4 download size. |

```yaml
- id: tool-generate-video
  name: '@deepseek-ai/dsh-tool-generate-video'
  config:
    apiKeyEnv: MONO_IMAGE_API_KEY
```

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-generate-video) is the exhaustive source for accepted fields.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`generate_video` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-generate-video), including duration and reference limits.

#### Token effect

Fixed schema cost per request while the unscoped tool is registered.

#### KV Cache effect

Prefix-stable while the schema is unchanged.

### Tool result

#### What the model sees

Success returns a compact Chinese text summary containing duration, resolution, orientation, and filename. The canonical result and persisted `tool/result.meta` carry only the durable attachment reference and display fields; vendor URLs and MP4 bytes are absent. Validation, vendor, timeout, and storage failures return an error tool result so the model can explain the failure or ask for a revised prompt.

#### Token effect

Only the retained summary or error adds tokens until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Foreground wait**: the tool remains active while the vendor job runs; it does not expose percentage progress to the model.
- **One returned video**: only the first valid result URL is persisted.
- **MP4 validation is intentionally narrow**: the downloader checks the ISO BMFF `ftyp` marker and byte limit, not every codec or track.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No runtime invariant companion is published. Per-call polling state stays inside the tool execution; the attachment provider owns file durability and integrity.

</details>
