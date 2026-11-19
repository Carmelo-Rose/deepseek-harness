---
description: "The model-facing generate_video tool: generates a MiniMax H3 short video, polls asynchronous work, and persists the resulting MP4 as a durable attachment."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

English | [中文](README.zh.md)

## Summary

Generate a MiniMax H3 video from a prompt, orientation, resolution, duration, and optional image or audio references. The model-facing `generate_video` tool and direct Web requests share vendor submission, polling, MP4 validation, and durable attachment storage; expiring vendor URLs never enter Session data. Omitted tool image URLs use up to nine images from the latest direct user message; direct requests use only their own uploaded images.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Hat reference template](#hat-reference-template)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `generate_video` | `prompt` (required); `aspectRatio` (`landscape`/`portrait`, default `landscape`); `resolution` (`480p`/`768p`/`1080p`, default `768p`); `duration` (default 5 seconds); optional integer `seed`; up to 9 `referenceImageUrls`; up to 3 `referenceAudioUrls` | Submits MiniMax H3 generation, polls asynchronous jobs, downloads and validates the first MP4, and returns a durable file attachment. `1080p` accepts at most 10 seconds; other resolutions accept at most 15. Omitted image URLs use only images in the latest direct user message; an explicit empty list disables references. |

-----

<a id="config"></a>
## Config

With Session and Session Projection services mounted, the package also provides a generated video Remote for the [Web composer](../../client/ui-generate-video/README.md). Direct requests use the same provider configuration without an LLM Turn. Their running and terminal checkpoints retain the prompt, output settings, reference images, and durable MP4 for Session replay. Provider failures become failed checkpoints; local cancellation becomes a stopped checkpoint. Restoring a Session after a Host restart stops abandoned jobs without submitting another vendor request.

| Key | Default | Meaning |
|---|---|---|
| `toolFeature` | omitted | Host-only registration activated for the Agent turn whose prompt carries the matching feature; omission registers normally. |
| `baseUrl` | `https://grsai.dakka.com.cn/v1/api/generate` | Complete generation endpoint. |
| `resultUrl` | `https://grsai.dakka.com.cn/v1/api/result` | Complete asynchronous-result endpoint. |
| `apiKey` | unset | Literal API key; overrides `apiKeyEnv`. |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | API-key environment variable, shared with image generation by default. |
| `model` | `minimax-h3` | Default vendor model id. |
| `models` | omitted | Optional selectable `{ id, label }` model catalog exposed through `videoGeneration.models()` and accepted per request; defaults to `model` when omitted. |
| `replyType` | `async` | `async` polling or vendor `json` response mode. |
| `timeoutMs` | `1200000` | Whole call budget. |
| `pollIntervalMs` | `5000` | Delay between result reads. |
| `maxVideoBytes` | `536870912` | Maximum MP4 download size. |
| `registerTool` | `true` | Register the model-facing `generate_video` tool. `false` keeps only the `videoGeneration` Remote (the shared web-app bundle uses this to keep generation on its direct Remote path). |

```yaml
- id: tool-generate-video
  name: '@deepseek-ai/dsh-tool-generate-video'
  config:
    apiKeyEnv: MONO_IMAGE_API_KEY
```

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-generate-video) is the exhaustive source for accepted fields.

<a id="hat-reference-template"></a>
### Hat reference template

The Web composer’s `hat-reference-v1` template calls `videoGeneration.remake` with one product image and a Session-owned source-video receipt. It reads the first ten seconds, analyzes the motion and product, corrects the first frame and up to two occlusion frames through `imageGeneration`, then generates one 480p H3 clip and restores the original audio locally. Product references are encoded as JPEG with a maximum edge of 1536 pixels before provider calls; the original upload remains stored. Only the head-worn hat changes in the requested reconstruction; handheld hats remain reference objects. Inputs, analysis, edit prompts, corrected references and output are retained in `video/generation` checkpoints.

For Grsai deployments where synchronous image requests outlast the connection timeout, set `MONO_IMAGE_REPLY_TYPE=async` in the Web Host environment. `MONO_IMAGE_TIMEOUT_MS` configures the shared image service budget (default 180000); `MONO_IMAGE_MAX_ATTEMPTS=1` disables vendor resubmission inside an image run (default 3). Analysis uses the configured `VIDEO_VISION_*` endpoint; tenants only select the template and attach the two media files. The template is independent of OpenMontage.

The workflow requires `fileUploads`, `fs`, `subprocess`, `videoPromptAnalysis` and `imageGeneration`, FFmpeg/FFprobe, and an execution filesystem shared with the Host. `maxSourceBytes` defaults to 100 MiB; `ffmpegCommand` and `ffprobeCommand` select deployment executables. Unsupported multi-shot or multi-presenter clips stop before reference generation. Failed or interrupted jobs never automatically submit a replacement job. Up to three reference-image runs and one video run may be billable; the image provider owns its configured retry policy.

The plan checks its inlined analysis clip against the shared `maxInlineBase64Bytes` ceiling before paid image or video generation. The preview is a generative remake. Identity, product lettering, occlusion consistency and lip sync need human review; original-audio muxing preserves the recording, not mouth movements. Source dialogue is not rewritten for the new product.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`generate_video` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-generate-video), including duration and reference limits. With `toolFeature` configured, only the Agent turn selected by the prompt receives this schema; ordinary input, turn completion, and disposal remove access. See [feature tool registration](../../core/tools/README.md).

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

No runtime invariant companion is published. The direct-job projection is derived from committed checkpoints, live cancellation remains operation-local, and the attachment provider owns file durability and integrity.

</details>
