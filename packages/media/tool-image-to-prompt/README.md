# @deepseek-ai/dsh-tool-image-to-prompt

English | [中文](README.zh.md)

The model-facing `image_to_prompt` tool: reverse-engineers an image URL into a Chinese text-to-image prompt describing its subject, style, composition, lighting, tone, and lens/texture, by calling a configurable OpenAI-compatible vision endpoint. It is a standalone single-purpose tool plugin (no capability seam): the vendor call lives directly inside this package's `execute()`, following the same shape as [`dsh-web-search-exa`](../../web/web-search-exa/README.md). The reverse-prompt instruction is fixed and always Chinese.

## Tool

| Tool | Args | Behavior |
|---|---|---|
| `image_to_prompt` | `imageUrl` (required string), `focus` (optional string — e.g. 光影、材质、构图) | Sends the image to the configured vision model and returns one Chinese text-to-image prompt string. The `focus` aspect, when given, appends a "特别侧重" line to the instruction. |

## Config

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI-compatible vision endpoint base URL; `/chat/completions` is appended. |
| `apiKeyEnv` | `VISION_API_KEY` | Environment variable holding the vision API key. An unset/empty variable fails the call loud before any request is sent. |
| `model` | `qwen-vl-max` | Vision model name sent with the reverse-prompt inference request. |
| `maxTokens` | `1024` | Completion cap (tokens) for the generated prompt. |
| `timeoutMs` | `120000` | Cooperative tool-call budget (ms), attached as `ToolDefinition.timeoutMs`. |

```yaml
- id: tool-image-to-prompt
  name: '@deepseek-ai/dsh-tool-image-to-prompt'
  config:
    baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
    apiKeyEnv: VISION_API_KEY
```

## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`image_to_prompt` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-image-to-prompt).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Config-driven `timeoutMs` changes or plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

A successful call returns the reverse-engineered prompt as plain text (the `render` projection). A missing API key, a non-2xx vendor status, an unprocessable or invalid-JSON body, or an empty completion returns `Error: <message>` and the registry marks the call `isError`. An abort is rethrown unchanged, so cancellation is not rewritten as a vendor failure. The request sets `redirect: 'error'` so a redirecting vendor endpoint fails loud instead of following silently.

#### Token effect

Only the retained result or error adds tokens; resent until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **URL-only**: the tool accepts an already-available image URL and never asks the user for one or reads a local file.
- **Single Chinese prompt**: the instruction always yields one Chinese text-to-image prompt; it never emits an English variant or extra explanation.
