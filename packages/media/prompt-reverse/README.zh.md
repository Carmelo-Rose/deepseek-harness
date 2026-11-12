---
description: "image_to_prompt 与 video_to_prompt 背后的共享反推提示词内核：一次 OpenAI 兼容的 chat-completions 调用，及其前置的凭据解析与指令侧重后缀。"
kind: "package-reference"
---

# @deepseek-ai/dsh-prompt-reverse

[English](README.md) | 中文

`image_to_prompt` 与 `video_to_prompt` 两个工具共享的反推提示词内核：一次 OpenAI 兼容的 `chat/completions` 调用，加上其前置的凭据解析与指令侧重处理。

## 概述

设置 `disableThinking` 时，请求发送千问的 `enable_thinking: false` 参数；调用方只应为兼容模型启用。

`image_to_prompt` 与 `video_to_prompt` 背后的共享内核：一次 OpenAI 兼容的 `chat/completions` 调用、其前置的凭据解析，以及跟在每个工具固定指令之后的侧重后缀。两个工具的差异只在工具名错误前缀、厂商端点名称、媒体内容部件，以及可选的侧重文本，因此这些就是参数。媒体部件之所以是工厂函数，是因为图像工具会追加第二个携带侧重文本的部件。

## 目录

- [导出](#exports)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="exports"></a>
## 导出

| 成员 | 签名 | 行为 |
|---|---|---|
| `requestReversePrompt` | `(request: ReversePromptRequest) => Promise<string>` | 发送一次 chat-completions 请求并返回裁剪后的完成文本。非 2xx 状态、无法解析的响应体、空的完成各自抛出一个 `<toolName>: <vendorLabel> API ...` 错误；`AbortError` 原样重抛，使取消永远不会被误报成厂商故障。 |
| `resolveReversePromptApiKey` | `(credentials, toolName, missingLabel) => string` | 返回非空的字面量 `apiKey`，否则返回非空的 `$apiKeyEnv`，再否则在任何厂商请求之前抛错。 |
| `instructionWithFocus` | `(base: string, focus?: string) => string` | 返回 `base`；当 `focus` 非空时返回 `base` 加上 `特别侧重` 后缀。 |

`ReversePromptRequest` 携带 `baseUrl`、`apiKey`、`model`、`maxTokens`、`toolName`、`vendorLabel`、已应用侧重的 `instruction`、`mediaUrl`、一个 `userContent` 工厂，以及一个协作式 `signal`。`toolName` 与 `vendorLabel` 逐字复现每个工具历史上的错误措辞；`userContent(mediaUrl)` 构造用户消息部件，好让调用方追加侧重文本。请求刻意使用裸 `fetch`：厂商的 `image_url` 与 `video_url` 内容块不属于 `@ai-sdk/openai-compatible` 的消息模型。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过调用它的 `image_to_prompt` 与 `video_to_prompt` 工具；本包自身不注册任何工具 schema 或结果文本。

#### KV Cache 影响

无。该内核只发送一次厂商 chat 请求，不参与 harness 的模型请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **指令由调用方持有**：内核发送工具传入的任意指令文本，自身不固定任何厂商提示词，因此每个工具保留自己的中文指令常量。
- **完成响应体只取子集**：只读取 `choices[0].message.content`，来源是一个字符串或一组 `{ type, text }` 部件；推理块、工具调用以及多余的 choice 会被忽略。
- **按 `ReversePromptRetry` 有选择地重试**：408/429/5xx 状态与网络失败按指数退避重试，最多 `maxRetries`（默认 `4`）次；首轮等待 `initialDelayMs`（默认 `3000`），单次上限 `maxDelayMs`（默认 `30000`）。响应带 `Retry-After` 头（秒数或 HTTP 日期）时以其为准，但仍受 `maxDelayMs` 上限约束。调用方的 `signal` 会立即中断等待并以 `AbortError` 重新抛出。媒体 URL 由调用方一次性解析，因此重试只重发小型 JSON 体，从不重新上传媒体。非瞬时状态码、无法解析的响应体与空完成仍然抛错且不重试，最终失败会被工具注册表呈现为 `isError: true`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

由一个内核持有共享的解码与错误分类，好让反推提示词的工具复用这套响应体处理，而不是每个工具各自带一份副本。请把工具专属的文本——固定的指令与侧重后缀调用——留在工具包里，而不是这里。

不发布运行时不变式伴生入口；该内核是一次无状态调用，没有属于自己的注册表、事件序列或持久数据关系。

</details>
