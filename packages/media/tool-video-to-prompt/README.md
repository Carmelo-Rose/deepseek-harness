---
description: "The model-facing `video_to_prompt` tool: reverse-engineers a video into a shot-by-shot breakdown, style summary, reusable video-generation prompt, speech transcript, and feasibility read through a configurable OpenAI-compatible omni endpoint, for users and maintainers choosing or configuring video analysis."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-video-to-prompt

English | [中文](README.zh.md)

Use `video_to_prompt` to turn a video into a shot breakdown, visual/audio style summary, reusable generation prompt, speech transcript, and feasibility read; the answer is Chinese by default with the English half available on request. Without a managed route, this tool and the hat-reference workflow share the configured `videoPromptAnalysis` settings. A managed video reverse route does not change the hat-reference workflow.

## Summary


Give the model the `video_to_prompt` tool: one call turns a video into a shot-by-shot breakdown, a picture-and-sound style summary, a reusable generation prompt, a speech transcript, a feasibility read, and a generation plan segmented to the generator's ceiling. The answer is Chinese unless `bilingual` asks for the English half. The default is an omni model, because the instruction asks about BGM, voiceover, and sound effects, which a picture-only model cannot answer. A local `videoPath` is read through `ctx.fs` and inlined as base64; an over-ceiling video fails loud with the numbers and workaround. A structured `presentationMeta` drives the Web client's modules.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Shared analysis](#shared-analysis)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `video_to_prompt` | `videoUrl` (http(s) or data URL), `videoPath` (local file), `focus` (optional string — e.g. 转场、音乐节奏、人物动作), `view` (optional enum — `commerce` 带货口播, `showcase` 纯展示, `narrative` 剧情叙事, `tutorial` 教程演示), `bilingual` (optional boolean) | Sends the video to the configured omni model as a `video_url` content block and returns the complete analysis. Exactly one of `videoUrl` and `videoPath` is accepted: zero and two both fail before any vendor request. A `videoUrl` is passed to the vendor verbatim; a `videoPath` is resolved and read through `ctx.fs` and inlined as a base64 data URL. The `focus` aspect, when given, appends a "特别侧重" line to the instruction; a `view`, when given, appends that viewpoint's emphasis after the preamble, and the two compose. `bilingual` adds the English half. |

The opening paragraphs, the `逐镜头拉片`, `总结`, and `可复用视频生成提示词` sections, and the whole English half are migrated verbatim from the Mono Chrome extension's `VIDEO_OMNI_PROMPT`, where they were validated against real short-form video; do not paraphrase them. Four sections are appended after that pinned core: `口播文案` (a verbatim per-shot transcript of speech), `复刻可行性` (a whole-video verdict plus per-shot risk), `逐镜头生成提示词` (one line per shot, visible things only, with `<商品>` and `<人物>` placeholders for replaceable subjects), and a trailing fenced block whose info-string is `video-spec`, reporting the aspect alone.

### Share pages

A share page is not a video file: handing `https://v.douyin.com/xxx` to the omni endpoint yields HTML, which the model then describes as though it were the video. So when the optional [`ctx.videoResolve`](../video-resolve/README.md) seam is mounted and a provider claims the URL, the tool resolves it to bytes and inlines them; the resolver's byte cap is derived from `maxInlineBase64Bytes` so both paths share one boundary. An unclaimed URL — an ordinary direct link — passes through untouched, and a `data:` URL is never offered to the seam. Without a mounted resolver the URL passes through as before: the vendor's own failure is the honest outcome, and the tool does not pretend a seam exists.

### Local files and the inline size ceiling

A `videoPath` read goes through the optional filesystem service (`ctx.get('fs')`), so it inherits the sandbox policy and the `FS_TOO_LARGE` cap that `readBytes` enforces at `maxLocalBytes`. Passing `videoPath` into a composition without that service fails loud rather than reaching for `node:fs`.

Base64 inflates a payload by roughly `1.37×` (a module constant, `BASE64_OVERHEAD_RATIO` — a property of the encoding, not of a deployment). A file whose encoded size would exceed `maxInlineBase64Bytes` fails with its size, the limit, and the instruction to upload it somewhere publicly reachable and pass `videoUrl` instead. Supported containers are `mp4`, `webm`, `mov`, `mkv`, and `avi`; anything else fails before the read.

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `toolFeature` | omitted | Host-only registration activated for the Agent turn whose prompt carries the matching feature; omission registers normally. |
| `baseUrl` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI-compatible omni endpoint base URL; `/chat/completions` is appended. |
| `apiKey` | omitted | Literal video-analysis API key. A non-empty value wins over `apiKeyEnv`; otherwise the tool reads `$apiKeyEnv` and fails before a vendor request when it is empty. |
| `apiKeyEnv` | `VIDEO_VISION_API_KEY` | Environment variable holding the video-analysis API key. |
| `model` | `qwen3.5-omni-plus` | Omni model name sent with the reverse-prompt inference request. |
| `maxInlineBase64Bytes` | `10000000` (10 MB) | Request-body ceiling for an inlined base64 video; a larger encoded payload fails loud. The default is DashScope's own cap on a base64 video, which is why it is decimal megabytes rather than mebibytes; raising it does not buy a bigger video, it only moves the rejection to the vendor. The same models accept 2GB behind a public URL. |
| `maxLocalBytes` | `104857600` (100 MiB) | Cap on a `videoPath` read, passed to `FileSystem.readBytes`. |
| `maxTokens` | `4096` | Completion cap (tokens); an answer carrying the shot table is much longer than an image prompt, and `bilingual` roughly doubles it again. |
| `timeoutMs` | `180000` | Cooperative tool-call budget (ms), attached as `ToolDefinition.timeoutMs`. |

```yaml
- id: tool-video-to-prompt
  name: '@deepseek-ai/dsh-tool-video-to-prompt'
  config:
    baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
    model: qwen3.5-omni-plus
    apiKeyEnv: DASHSCOPE_API_KEY
```

Pointing `baseUrl` and `model` at another OpenAI-compatible gateway is a one-line change, but the endpoint must accept a `video_url` content block and the model must hear the audio track for the audio sections to carry real content.

<a id="shared-analysis"></a>
### Shared analysis

`videoPromptAnalysis` serves both this tool and the [hat reference workflow](../tool-generate-video/README.md#hat-reference-template) using the same deployment endpoint, key, model and timeout. `supportsAudio` defaults to true; set it to false for visual-only models so ordinary reverse prompting marks audio sections unanalysed. The Web profile uses `DASHSCOPE_API_KEY`; set `apiKeyEnv` in the profile patch to select another key variable. `VIDEO_VISION_BASE_URL`, `VIDEO_VISION_MODEL` and `VIDEO_VISION_SUPPORTS_AUDIO=false` override the endpoint, model and audio capability; unset overrides retain the DashScope defaults. Hat planning reads the source clip and product photo together and returns a validated motion/product plan; its audio is restored from the source file rather than inferred. The plan checks its inlined clip against `maxInlineBase64Bytes` before submitting image or video generation.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`video_to_prompt` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-video-to-prompt). With `toolFeature` configured, only the Agent turn selected by the prompt receives this schema; ordinary input, turn completion, and disposal remove access. See [feature tool registration](../../core/tools/README.md).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Config-driven `timeoutMs` changes or plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

A successful call returns the complete analysis as plain text (the `render` projection), exactly as the vendor produced it, and concludes the turn without another chat-model request. The Web card directly presents the breakdown, summary, and copy controls. On failure the description asks it to relay the error and stop rather than reaching for `web_fetch` or a shell to fetch the page itself. Persisted `tool/result.meta` carries the structured projection (`shots`, `storyboard`, `summary`, `reusablePrompt`, `script`, `feasibility`, `aspect`, `groups`) and the compact source label only — never the megabyte-scale `data:` URL used to inline a local file, which would leave the tool card loading behind the WebSocket mux. A missing API key, an argument pair that is not exactly one source, an unsupported container, an over-ceiling payload, a missing filesystem service, a non-2xx vendor status, an unprocessable or invalid-JSON body, or an empty completion each returns `Error: <message>` and the registry marks the call `isError`, so the session model may continue. An abort is rethrown unchanged, so cancellation is not rewritten as a vendor failure. The request sets `redirect: 'error'` so a redirecting vendor endpoint fails loud instead of following silently.

#### Token effect

Only the retained result or error adds tokens; resent until compaction. A full breakdown is substantially larger than an image prompt, and `bilingual` roughly doubles it — budget for `maxTokens` worth of result text per call.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No object-storage upload seam**: a local video whose base64 size exceeds `maxInlineBase64Bytes` cannot be analyzed at all — the tool fails loud and asks the user to host the file themselves. The upstream Mono extension solved this with a veFaaS-signed pre-signed URL plus TOS object storage, which is not migrated here because dsh has no object store. The natural shape is a `ctx.mediaUpload` Service Definition with a provider mounted only where a store exists; `inlineLocalVideo()` is the single seam that would call it.
- **Omni model required for the audio sections**: the instruction asks for BGM, voiceover, and sound effects per shot. A picture-only vision model registers and returns text, but those cells will be empty or invented. A frame-extraction fallback for such models (ffmpeg keyframes reused through the existing image path) is not implemented.
- **Share-link resolution is Douyin-only and optional**: it requires the `ctx.videoResolve` seam plus a provider. [`dsh-video-resolve-douyin`](../video-resolve-douyin/README.md) ships one; Xiaohongshu and Bilibili have none, and their links reach the vendor unresolved.
- **A composer-attached video still pays the inline ceiling**: an attached video uploads and reaches the model as an execution-world path, which arrives here as `videoPath` — so the `maxInlineBase64Bytes` limit applies exactly as it does to any other local file.
- **No segmented analysis for long video**: a video past the model's duration ceiling is not split and merged; the vendor's own limit is the limit.
- **Tolerant parsing, not guaranteed structure**: `presentationMeta` is parsed out of free-form vendor text. Drifting formatting degrades to `shots: []`, a drifted trailing `video-spec` block degrades to `aspect: ''`, and a duration cell without a number degrades the segmented plan to `groups: []` — none of them fails the call, because the complete answer is already the model-visible result.
- **Configured credential required**: `apiKey` or the configured `$apiKeyEnv` must be non-empty. The tool fails before contacting the endpoint when neither is available.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The shared `videoPromptAnalysis` service owns the endpoint and request settings used by reverse prompting and hat planning. It delegates transport to `dsh-prompt-reverse` and supplies the `video_url` block directly because the OpenAI-compatible SDK message model does not include that block.

The pinned model-facing text in `src/prompt.ts` — the opening paragraphs, `逐镜头拉片`, `总结`, `可复用视频生成提示词`, and the whole English half — is migrated verbatim from Mono. Do not paraphrase it; its wording is what produced usable breakdowns in production use. The four appended sections and the four viewpoint suffixes are this repository's own wording. `src/parse.ts` owns every bound applied to the parsed meta (`MAX_SHOTS`, `MAX_CELL_CHARS`, `MAX_SECTION_CHARS`, `MAX_STORYBOARD_CHARS`, `MAX_SHOT_PROMPT_CHARS`, `MAX_GROUPS`, `MAX_GROUP_PROMPT_CHARS`) because that value is persisted into the session log and crosses the WebSocket mux. Where it splits the answer into `storyboard` and `summary` is migrated from Mono's `splitVideoBlock` (`src/popup/workflow-video.js`) — the first summary heading, so the reusable prompt travels with the summary; `SUMMARY_ENDINGS` then closes that block at the appended sections, so the summary stays the pair of blocks the card's copy action hands out. The segmented generation plan lives in `parse.ts` too: grouping is a pure function of the shot table's durations against the generator's single-call ceiling (`MAX_GROUP_SECONDS`, mirrored rather than tuned), and asking the model for it would create a second source of truth. The trailing spec block is identified by its `video-spec` info-string first and by its content second, because a live omni call answered with a plain `json` fence; only a block that validates is stripped, so an unrelated code block stays in the answer.

No runtime invariant companion is published; the package registers one stateless tool with no independent event sequence or mutable data relation beyond the tool registry's own contracts.

</details>
