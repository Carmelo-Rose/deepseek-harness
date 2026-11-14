---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-13-fork-source-metadata

[English](2026-11-13-fork-source-metadata.md) | 中文

## 概述

在重试来源和 Timeline 优先级通知的基础上，为消息来源记录单次提示的工具选择、浏览器原始文件夹归属和子代理结束原因。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-fork-source-metadata
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-05-timeline-priority-notice"
    after: "a60f26ba23c6898d5e9e29822aab4d3facdb27ae754adb481ad1aaa73e56f1b5"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-05-timeline-priority-notice"
    after: "51afd6c7a1f5342d8316f2ff871bc46ae312e7ced8e37c129dd5be9c222e993a"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-05-timeline-priority-notice"
    after: "b59ad9e2f0772c1f2978b3503abc00b8fa020f8c28268c45f23d0162da22709f"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-05-timeline-priority-notice"
    after: "41f970def5a8f2ef1d7b5f72a029065017c4b2363f960c38148e267eea5a800e"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

合并后的读取器可读取来自此前 fork 与官方两个父版本的记录。缺少 `toolFeature` 时沿用普通提示的行为；文件夹来源缺失、损坏或与附件不对应时保留普通附件展示。缺少 `stopReason` 表示原因未知；写入方始终从封闭的终止原因联合中记录该字段。重试来源不携带这些字段。旧版 V4 读取器接受原有的生产者来源类型，并保留额外的 JSON 来源元数据。没有单次提示工具选择功能的运行时仍会读取消息和已记录的工具声明，但不会激活实时工具选择。事件判别字段、必填字段、模型可见消息正文和会话格式版本保持不变。

<a id="verification"></a>
## 验证

在官方同一批根上的 Timeline 优先级通知记录之后重新记录。合并产物上 Host 与 Client 库构建、Host 测试类型检查通过。本记录未运行 Linux 快照流水线和全仓测试。

<a id="dev-note"></a>
## 开发备注

无。
