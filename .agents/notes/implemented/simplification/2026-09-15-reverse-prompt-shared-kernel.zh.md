# Agent Note: 抽出共享的反推提示词内核

Status: implemented

[English](2026-09-15-reverse-prompt-shared-kernel.md) | 中文

## Problem

`image_to_prompt` 与 `video_to_prompt` 两个工具各自带着自己的一份 OpenAI 兼容 `chat/completions` 调用：相同的响应信封解码、相同的「字面量优先、再取环境变量」凭据解析、相同的 `AbortError` 透传，以及相同的非 2xx / 无法解析 / 空完成分类。真正不同的只有端点基址、模型、工具名错误前缀、厂商标签、媒体内容部件，以及可选的侧重文本。两份逐字副本会各自漂移，而且在内核层面都没有归属测试。

## Decision

[`@deepseek-ai/dsh-prompt-reverse`](../../../../packages/media/prompt-reverse/README.zh.md) 拥有这次共享调用。[`requestReversePrompt`](../../../../packages/media/prompt-reverse/src/index.ts) 发送一次 chat-completions 请求、解码响应信封、对失败分类，并原样重抛 `AbortError`；`resolveReversePromptApiKey` 在任何请求之前解析「字面量优先、再取环境变量」的凭据；`instructionWithFocus` 追加侧重后缀。每个工具传入自己的指令常量、`toolName` 错误前缀、`vendorLabel` 和一个 `userContent` 工厂——图像工具追加一个携带侧重的文本部件，而视频工具只发送它的 `video_url` 部件。经[`image_to_prompt`](../feature/2026-08-21-image-to-prompt-vision-call.zh.md) 每个工具保留自己的 `cordis.yml`、`Config` 和工具 schema；搬进内核的只有请求与解码路径。

## Alternatives considered

- **保留重复。** 已否定：信封解码与错误分类的两份副本会独立漂移，并在内核层面无人覆盖。
- **完整能力 seam（在 `ctx` 下拆 Service Definition / Service Provider / Consumer）。** 已否定：这里只有一个无状态调用和两个同层调用方，为一套没有可分叉观测的行为去立一个服务、注册表和生命周期并不成立。
- **把内核放进其中一个工具包再跨包导入。** 已否定：那会让 `video_to_prompt` 为共享逻辑依赖 `image_to_prompt`，是兄弟工具之间的反向依赖。

## Consequences

[`prompt-reverse` 的单元测试](../../../../packages/media/prompt-reverse/tests/prompt-reverse.spec.ts)拥有解码与失败分类；`toolName` 与 `vendorLabel` 逐字复现每个工具历史上的错误措辞，因此两个工具的行为、loader 以及 [`tool-image-to-prompt`](../../../../packages/media/tool-image-to-prompt/tests/tool-image-to-prompt.spec.ts) 快照断言针对内核仍保持绿色。该内核是 host tsconfig 聚合工程中的新 workspace 成员，也进入两个工具的 project references 与 peerDependencies。模型可见文本、Session 格式和配置格式均不改变。
