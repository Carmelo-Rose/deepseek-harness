---
kind: upgrade-guide
description: "反推工具成功后直接结束轮次，模型请求恢复具有有限总时长。"
---

# 反推结果交付与重试时长

[English](guide.md) | 中文

## 变更

`image_to_prompt` 与 `video_to_prompt` 调用成功并记录工具结果后，直接结束当前轮次，不再请求助手消息来复述或总结结果。Web 客户端直接展示结果和复制按钮，未解析为结构化内容的视频答案也可直接查看。

提供方 `retryPolicy` 默认具有 120000 ms 的恢复预算，从首次安排重试开始计算，包含退避等待与正在执行的重试请求。首次请求仍受适配器配置的超时限制。恢复预算耗尽时，以触发重试的失败结束轮次；用户主动取消仍单独处理。

## 迁移

1. 如果 SDK 消费方等待这些工具之后的最终 `assistant/message`，改为读取成功的 `tool/result` 和已完成的 `turn/end`。已持久化的结果仍可读取。
2. 如果提供方需要不同于 120000 ms 的恢复窗口，设置其 `retryPolicy.maxElapsedMs`。对于 `llm-pi-ai`，该设置位于 `config.providers.<provider>.retryPolicy` 下。
3. 确认每次反推成功后完整结果直接显示，不再请求模型；限流恢复在配置的预算内停止。
