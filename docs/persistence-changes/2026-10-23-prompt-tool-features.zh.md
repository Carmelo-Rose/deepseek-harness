---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-23-prompt-tool-features

[English](2026-10-23-prompt-tool-features.md) | 中文

## 概述

在 V4 子智能体结束通知来源记录的基础上，为用户消息来源记录单次提示的工具选择。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-23-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "102a3b565b43b77ec2b626a7a065d74b3560bb4e0e943a067852f14acf31f990"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "52acca8937bbc7ed475645c722110143887fa0d148d3cccca8c7c5ee83c9ced0"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "12ee9b17ffaad58c45155ba9fc6eef5b31eaab2194a35048cce515585f2b0448"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "f5140e43eebcb9e4cc013060919d7bb30cd05678e1bb2914cbdcbd87c5496779"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

合并后的读取器可读取来自两个父分支的记录。缺少 `toolFeature` 时沿用普通提示的行为。缺少 `stopReason` 时保留通用结束通知标题，也不会从通知正文推断结果。两个字段分别属于不同的来源类型。旧版 V4 读取器接受原有的生产者来源类型，并保留额外的 JSON 来源元数据。没有单次提示工具选择功能的运行时仍会读取消息和已记录的工具声明，但不会激活实时工具选择。没有结束状态展示的读取器仍保留通知正文。事件判别字段、模型可见消息正文和会话格式版本保持不变。

<a id="verification"></a>
## 验证

Vitest 的 60 项定向测试通过，覆盖提示工具选择、请求准入与重试、结束通知及提供方适配器。原生 V4 来源准入及来源信息保留另有 34 项测试通过。合并产物通过 46 项 Web 浏览器检查和三项使用构建产物的离线子智能体场景。会话投影检查也通过。

<a id="dev-note"></a>
## 开发备注

无。
