---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-04-fork-source-metadata

[English](2026-11-04-fork-source-metadata.md) | 中文

## 概述

在整合后的 Timeline 通知转换之后，为消息来源元数据记录单次提示的工具选择、浏览器原始文件夹归属和子代理结束原因。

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
    previous: "2026-11-25-latest-reminder-source"
    after: "5795ec2fec2c03b612e55a68384ecfb7200645e19c2b39e4ac92b13d243cf352"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "4404ffd7b4a80f25222214b89c975c929aef75bc4d86d4eec17c3cdefea2ed2f"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "95c03de6202712e85463cea47c679e2c8fce0c93701b27e54816cd9feacb1992"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "57bced5131711fa1b0fa77fa43a087002a71a0c21f3e2421d755a2e2afaf6a6b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

合并后的读取器可读取早期 fork 与官方写入方的记录。缺少 toolFeature 时沿用普通提示的行为；文件夹来源缺失、损坏或与附件不对应时保留普通附件展示。缺少 stopReason 表示原因未知；写入方始终从封闭的终止原因联合中记录该字段。重试来源不携带这些字段。旧版 V4 读取器接受原有的生产者来源类型，并保留额外的 JSON 来源元数据。没有单次提示工具选择功能的运行时仍会读取消息和已记录的工具声明，但不会激活实时工具选择。事件判别字段、必填字段、模型可见消息正文和会话格式版本保持不变。

<a id="verification"></a>
## 验证

持久化模式历史校验和目录重生成确认了整合后的根模式。针对消息来源投影和上传准入的定向 Vitest 检查覆盖了合并后的来源元数据。

<a id="dev-note"></a>
## 开发备注

无。
