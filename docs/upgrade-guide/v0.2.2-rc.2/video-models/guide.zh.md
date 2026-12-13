---
kind: upgrade-guide
description: "视频生成改用明确模型、统一比例、具名素材角色及新的必需 Session 事件。"
---

# 多模型视频生成

[English](guide.md) | 中文

## 变更

视频直接请求选择已启用的模型，通过 `input` 明确参考素材、首尾帧或视频角色，代替顶层 `images` 与 `referenceAudioUrls`。请求比例使用 `16:9`、`9:16` 等值；只有 GrsAI 适配层使用 H3 的 `landscape`、`portrait` 写法。`Config.model` 仍表示默认模型，但必须是 `enabledModels` 中受支持的条目。

新的直接任务写入必需的 `video/generation-v2` 事件。旧读取端会拒绝包含此事件的 Session，请先升级再打开。已有 `video/generation` 记录继续可读，不会被改写。帽子重制保留十秒 H3 行为。

异步视频提交使用单独的 `submissionTimeoutMs` 预算，并对确认发生在发送前的连接失败重试一次。直接调用和工具调用会将该预算加到 `timeoutMs`；帽子重制仍以 `timeoutMs` 作为整次调用预算。提交不再跟随重定向，结果超时消息不再包含厂商任务 ID。

## 迁移

1. 同时升级 Host 和 Web 客户端，保留 `apiKeyEnv` 与 GrsAI 端点配置。用 `enabledModels` 指定部署允许的模型，默认列表为 `minimax-h3` 和 `wan-3.0`。
2. 按生成的 Remote 类型更新直接调用方，发送模型 ID 和统一比例，将素材放入 `input.kind` 对应的 `references`、`frames` 或 `video-reference`。视频参考使用当前 Session 的文件上传凭据，不使用 Host 路径。
3. 将模型工具调用中的 `portrait`/`landscape` 更新为 `9:16`/`16:9`。Wan 接受3–15秒，H3接受1–15秒且1080p最长十秒，两者默认五秒。
4. 重新构建应用和生成的 Remote 产物，确认模型菜单列出已启用模型、旧结果仍可下载。检查新直接任务记录的模型和独立源视频/输出引用。真实生成另行计费，停止本地等待不会取消服务商任务。
5. 检查已配置的 `tool-generate-video.timeoutMs`；如果默认的 120 秒不适合部署环境，设置 `submissionTimeoutMs`。将 `baseUrl` 设置为不发生重定向的最终生成地址。在 `$DSH_HOME/storages/video_generation_diagnostics.jsonl` 中检查关联的视频阶段和厂商任务 ID。
