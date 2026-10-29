---
description: "Shared reverse-prompt kernel behind image_to_prompt and video_to_prompt: one OpenAI-compatible chat-completions call, its credential resolution, and the instruction-focus suffix."
kind: "package-reference"
---

# @deepseek-ai/dsh-prompt-reverse

English | [中文](README.zh.md)

The reverse-prompt kernel shared by the `image_to_prompt` and `video_to_prompt` tools: one OpenAI-compatible `chat/completions` call plus the credential resolution and instruction focus that precede it.

## Summary

When `disableThinking` is set, the request sends Qianwen's `enable_thinking: false` parameter; callers select it only for compatible models.

Shared kernel behind `image_to_prompt` and `video_to_prompt`: one OpenAI-compatible `chat/completions` call, the credential resolution that precedes it, and the focus suffix that follows each tool's pinned instruction. The two tools differ only in the tool-name error prefix, the vendor's endpoint label, the media content part, and the optional focus text, so those are the parameters. The media part is a factory because the image tool appends a second, focus-carrying text part.

## Table of Contents

- [Exports](#exports)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="exports"></a>
## Exports

| Member | Signature | Behavior |
|---|---|---|
| `requestReversePrompt` | `(request: ReversePromptRequest) => Promise<string>` | Posts one chat-completions request and returns the trimmed completion text. A non-2xx status, an unprocessable body, and an empty completion each throw a `<toolName>: <vendorLabel> API ...` error; an `AbortError` rethrows unchanged so cancellation is never reported as a vendor outage. |
| `resolveReversePromptApiKey` | `(credentials, toolName, missingLabel) => string` | Returns a non-empty literal `apiKey`, else a non-empty `$apiKeyEnv`, else throws before any vendor request. |
| `instructionWithFocus` | `(base: string, focus?: string) => string` | Returns `base`, or `base` plus the `特别侧重` suffix when `focus` is non-empty. |

A `ReversePromptRequest` carries `baseUrl`, `apiKey`, `model`, `maxTokens`, `toolName`, `vendorLabel`, the already-focused `instruction`, the `mediaUrl`, a `userContent` factory, and a cooperative `signal`. `toolName` and `vendorLabel` reproduce each tool's historical error wording verbatim; `userContent(mediaUrl)` builds the user message parts so a caller may append the focus text. The request is a bare `fetch` on purpose: the vendor's `image_url` and `video_url` content blocks are not part of the `@ai-sdk/openai-compatible` message model.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `image_to_prompt` and `video_to_prompt` tools that call it; this package registers no tool schema or result text of its own.

#### KV Cache effect

None. The kernel sends one vendor chat request and performs no harness model-request composition.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Instruction is caller-owned**: the kernel sends whatever instruction text a tool passes and pins no vendor prompt of its own, so each tool keeps its own Chinese instruction constant.
- **Completion-envelope subset**: only `choices[0].message.content` is read, from a string or a list of `{ type, text }` parts; reasoning blocks, tool calls, and additional choices are ignored.
- **Selective retry under `ReversePromptRetry`**: 408/429/5xx statuses and network failures retry with exponential backoff up to `maxRetries` (default `4`), starting at `initialDelayMs` (default `3000`) and capped at `maxDelayMs` (default `30000`). A `Retry-After` header (seconds or HTTP date) wins over the computed delay but is still capped by `maxDelayMs`. The caller's `signal` aborts any in-flight retry wait and rethrows as `AbortError`. The media URL is resolved once by the caller, so retries only resend the small JSON body — they never re-upload media. Non-transient statuses, unprocessable bodies, and empty completions still throw without retry, and the tool registry surfaces any final failure as `isError: true`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

One kernel holds the shared decode and error classification so a reverse-prompt tool reuses the envelope handling instead of each tool carrying its own copy. Keep tool-specific text — the pinned instruction and the focus suffix call — in the tool package, not here.

No runtime invariant companion is published; the kernel is a stateless call with no registry, event sequence, or durable data relation of its own.

</details>
