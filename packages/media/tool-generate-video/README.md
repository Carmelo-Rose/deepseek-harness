---
description: "The model-facing generate_video tool: generates MiniMax H3 or Wan 3.0 video, polls asynchronous work, and persists the resulting MP4 as a durable attachment."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

English | [中文](README.zh.md)

## Summary

Generate a MiniMax H3 or Wan 3.0 video with model-specific output settings and reference materials. Both models generate at most fifteen seconds; H3 at 1080p is limited to ten seconds. Wan accepts a Session-owned reference MP4 with optional images. The tool and direct Web requests share request validation, GrsAI submission, polling and durable MP4 storage. Provider result URLs and encoded video bytes never enter Session data.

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
| `generate_video` | Required `prompt`; optional enabled `model`, numeric `aspectRatio`, `resolution`, `duration`, `seed`, H3-only `promptSkill`; image/audio URLs, paired `firstFrame`/`lastFrame`, or a current-message `referenceVideoAttachmentId` with `startSeconds`/`requireAudio` | Validates the selected model's limits, submits once, polls, and persists the first MP4. Omitted image URLs use the latest direct user message's images; an explicit empty list disables them. Frames exclude other reference materials; video references exclude separate audio. |

H3 supports `16:9`/`9:16`, 480p/768p/1080p, 1–15 seconds (1080p: 1–10), nine images and three audio references. Wan supports `16:9`/`9:16`/`21:9`/`4:3`/`1:1`/`3:4`, 480p/720p/1080p, 3–15 seconds, ten images and five audio references of at most fifteen seconds each. Defaults are five seconds and `9:16`, with 768p for H3 and 720p for Wan. The provider validates remote audio duration.

Wan reference-video requests carry one MP4 encoded by the Host as a data URI in `videos[].url`, with an explicit start offset and sound policy. Direct callers supply a Session-owned upload receipt; the model tool selects a file attached to the latest user message. Source and output attachment roles remain separate. The input byte limit and complete encoded-request limit apply before provider submission. Video references can accompany images, but not frames or independent audio in this interface.

-----

<a id="config"></a>
## Config

With Session, Session Projection and Agent services mounted, the package also provides a generated video Remote for the [Web composer](../../client/ui-generate-video/README.md). Direct requests use the same provider configuration without an LLM Turn. Their running and terminal checkpoints retain the prompt, output settings, reference images, and durable MP4 for Session replay. Provider failures become failed checkpoints; local cancellation becomes a stopped checkpoint. Restoring a Session after a Host restart stops abandoned jobs without submitting another vendor request.

When the Session title service is mounted, the first accepted direct video job in an untitled conversation sets its title to `视频生成 - MMDD`, using the Host's local date. Later jobs preserve the title.

An accepted job keeps its GrsAI task ID when a result query hits a network failure or GrsAI returns its missing-result response. The generator polls that ID within `timeoutMs`. An MP4 download that fails to connect has up to three attempts spaced by `pollIntervalMs`. Submission retries once only when the connection fails before sending; a timed-out, interrupted, or redirected submission has an unknown outcome and is not resubmitted. Configure the final generation URL: submission does not follow redirects. The Host appends the job ID, session ID when available, stage, vendor task ID when received, provider status, and safe error codes or categories to `$DSH_HOME/storages/video_generation_diagnostics.jsonl` without prompts, media, URLs, or credentials.

| Key | Default | Meaning |
|---|---|---|
| `toolFeature` | omitted | Host-only registration activated for the Agent turn whose prompt carries the matching feature; omission registers normally. |
| `baseUrl` | `https://grsai.dakka.com.cn/v1/api/generate` | Complete generation endpoint. |
| `resultUrl` | `https://grsai.dakka.com.cn/v1/api/result` | Complete asynchronous-result endpoint. |
| `apiKey` | unset | Literal API key; overrides `apiKeyEnv`. |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | API-key environment variable, shared with image generation by default. |
| `model` | `minimax-h3` | Default supported model; must be enabled. |
| `enabledModels` | `[minimax-h3, wan-3.0]` | Distinct models offered to callers; unknown IDs fail configuration. |
| `maxReferenceVideoBytes` | `33554432` | Maximum reference MP4 bytes, checked before encoding and while reading. |
| `maxRequestBytes` | `134217728` | Maximum complete JSON request bytes after base64 encoding. |
| `replyType` | `async` | `async` polling or vendor `json` response mode. |
| `timeoutMs` | `1200000` | Generation budget; async direct and tool calls add the submission budget. The hat-reference workflow uses this as its whole-call budget. |
| `submissionTimeoutMs` | `120000` | Maximum async submission and response time, shared by both connection attempts. Synchronous `json` responses use `timeoutMs`. |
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

The workflow requires an enabled `minimax-h3` model, `fileUploads`, `fs`, `subprocess`, `videoPromptAnalysis` and `imageGeneration`, FFmpeg/FFprobe, and an execution filesystem shared with the Host. `maxSourceBytes` defaults to 100 MiB; `ffmpegCommand` and `ffprobeCommand` select deployment executables. Unsupported multi-shot or multi-presenter clips stop before reference generation. Failed or interrupted jobs never automatically submit a replacement job. Up to three reference-image runs and one video run may be billable; the image provider owns its configured retry policy.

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

Success returns a compact Chinese text summary containing the model, duration, resolution, ratio, and filename. The canonical result and persisted `tool/result.meta` carry only the durable attachment reference and display fields; vendor URLs and MP4 bytes are absent. Validation, vendor, timeout, and storage failures return an error tool result so the model can explain the failure or ask for a revised prompt.

#### Token effect

Only the retained summary or error adds tokens until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Foreground wait**: the tool remains active while the vendor job runs; it does not expose percentage progress to the model.
- **One returned video**: only the first valid result URL is persisted.
- **MP4 validation is intentionally narrow**: the downloader checks the ISO BMFF `ftyp` marker and byte limit, not every codec or track.
- **An uncertain submit is not repeated**: when delivery of the generation request is not known, the checkpoint says the provider may already have accepted the job. That job can still finish and be billed.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No runtime invariant companion is published. The direct-job projection is derived from committed checkpoints, live cancellation remains operation-local, and the attachment provider owns file durability and integrity.

</details>
