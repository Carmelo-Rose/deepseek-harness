---
description: "The model-facing `image_to_prompt` tool: reverse-engineers an image into a Chinese text-to-image prompt through a configurable OpenAI-compatible vision endpoint, for users and maintainers choosing or configuring prompt generation."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-image-to-prompt

English | [中文](README.zh.md)

The model-facing `image_to_prompt` tool: reverse-engineers an image URL into a Chinese text-to-image prompt describing its subject, style, composition, lighting, tone, and lens/texture, by calling a configurable OpenAI-compatible vision endpoint. It is a standalone single-purpose tool plugin (no capability seam): the vendor call lives directly inside this package's `execute()`, following the same shape as [`dsh-web-search-exa`](../../web/web-search-exa/README.md). The reverse-prompt instruction is fixed and always Chinese.

## Summary

Give the model the `image_to_prompt` tool: one call turns an image — a URL, a data URL, or the latest user-attached session image — into a single always-Chinese text-to-image prompt covering subject, style, composition, lighting, tone, and lens or texture. Config points it at any OpenAI-compatible vision endpoint, and an optional `focus` appends a “特别侧重” line to the fixed instruction. Choose it when the model must describe an existing image for re-generation; it returns plain text the session model can output directly.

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
| `image_to_prompt` | `imageUrl` (optional http(s) or data URL), `focus` (optional string — e.g. 光影、材质、构图) | Sends the image to the configured vision model and returns one Chinese text-to-image prompt string. When `imageUrl` is omitted, the latest user-attached session image is read through `ctx.attachments` and sent as a data URL. The `focus` aspect, when given, appends a "特别侧重" line to the instruction. |

-----

<a id="config"></a>
## Config

The gateway model policy can select a Qianwen model for each image reverse request; without a policy the configured endpoint and credential remain in use.

| Key | Default | Meaning |
|---|---|---|
| `toolFeature` | omitted | Host-only registration activated for the Agent turn whose prompt carries the matching feature; omission registers normally. |
| `baseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | OpenAI-compatible vision endpoint base URL; `/chat/completions` is appended. |
| `apiKey` | omitted | Literal vision API key. A non-empty value wins over `apiKeyEnv`; otherwise the tool reads `$apiKeyEnv` and fails before a vendor request when it is empty. |
| `apiKeyEnv` | `VISION_API_KEY` | Environment variable holding the vision API key. |
| `model` | `doubao-seed-1-6-vision-250815` | Vision model name sent with the reverse-prompt inference request. |
| `maxTokens` | `1024` | Completion cap (tokens) for the generated prompt. |
| `timeoutMs` | `120000` | Cooperative tool-call budget (ms), attached as `ToolDefinition.timeoutMs`. |

```yaml
- id: tool-image-to-prompt
  name: '@deepseek-ai/dsh-tool-image-to-prompt'
  config:
    baseUrl: https://ark.cn-beijing.volces.com/api/v3
    model: doubao-seed-1-6-vision-250815
```

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`image_to_prompt` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-image-to-prompt). With `toolFeature` configured, only the Agent turn selected by the prompt receives this schema; ordinary input, turn completion, and disposal remove access. See [feature tool registration](../../core/tools/README.md).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Config-driven `timeoutMs` changes or plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

A successful call returns the reverse-engineered prompt as plain text (the `render` projection). The successful tool result concludes the turn without another chat-model request. The Web client shows the prompt outside the tool disclosure with a copy control. Persisted `tool/result.meta` and the generic result card carry that prompt only — never the vendor `data:` URL used to fetch a session attachment. A missing API key, a non-2xx vendor status, an unprocessable or invalid-JSON body, or an empty completion returns `Error: <message>` and the registry marks the call `isError`, so the session model may continue. An abort is rethrown unchanged, so cancellation is not rewritten as a vendor failure. The request sets `redirect: 'error'` so a redirecting vendor endpoint fails loud instead of following silently.

#### Token effect

Only the retained result or error adds tokens; resent until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Session attachment or fetchable URL**: omitting `imageUrl` uses the latest user-attached image in derived session history. An explicit `imageUrl` must be http(s) or a data URL; local filesystem paths are rejected. The vendor `data:` URL is request-local and is not written to the session event.
- **Single Chinese prompt**: the instruction always yields one Chinese text-to-image prompt; it never emits an English variant or extra explanation.
- **Configured credential required**: `apiKey` or the configured `$apiKeyEnv` must be non-empty. The tool fails before contacting the vision endpoint when neither is available.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

A standalone single-purpose tool (no capability seam): the vendor call lives directly in this package's `execute()`, modeled on `dsh-web-search-exa`. Keep the reverse-prompt instruction and its optional `focus` suffix Chinese-only and in sync with the shipped default model.

No runtime invariant companion is published; the package registers one stateless tool with no independent event sequence or mutable data relation beyond the tool registry's own contracts.

</details>
