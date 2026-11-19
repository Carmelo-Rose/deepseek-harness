---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-04-fork-source-metadata

[English](2026-11-04-fork-source-metadata.md) | 中文

## 概述

在重试来源的基础上，为消息来源记录单次提示的工具选择、浏览器原始文件夹归属和子代理结束原因。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-04-fork-source-metadata
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-retry-control-input"
    after: "39fd35e5657525f78921692fe79254ab36266704476c7726d7df749062b30596"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-retry-control-input"
    after: "8d6000b235ecae5120a646efdf5c35f881940977623a885f5729cbbac192f8bd"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-retry-control-input"
    after: "de211a14c663f197c31347c5ec461e25f6256f923ba29234ef9d1420ed79793d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-retry-control-input"
    after: "3a676608f5244256b424bb5b6070fdadf3e101c720cf8237e593f32ed9f309ce"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

合并后的读取器可读取来自此前 fork 与官方两个父版本的记录。缺少 `toolFeature` 时沿用普通提示的行为；文件夹来源缺失、损坏或与附件不对应时保留普通附件展示。缺少 `stopReason` 表示原因未知；写入方始终从封闭的终止原因联合中记录该字段。重试来源不携带这些字段。旧版 V4 读取器接受原有的生产者来源类型，并保留额外的 JSON 来源元数据。没有单次提示工具选择功能的运行时仍会读取消息和已记录的工具声明，但不会激活实时工具选择。事件判别字段、必填字段、模型可见消息正文和会话格式版本保持不变。

<a id="verification"></a>
## 验证

`session-controller` 的会话投影与上传准入、输入框、附件和 open-in-app 客户端的定向 Vitest 检查在合并产物上通过。Host 与 Client 库构建通过。本记录未运行 Linux 快照流水线和全仓测试。

<a id="dev-note"></a>
## 开发备注

无。
