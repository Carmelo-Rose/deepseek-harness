---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-08-image2-nano-banana-2-1

[English](2026-10-08-image2-nano-banana-2-1.md) | 中文

## 概述

增加可选的 modelV3 与 referenceModelsV3，使 Image2 能记录 Nano Banana 2.1。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-08-image2-nano-banana-2-1
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-01-image2-reference-swap"
    after: "3dfdd63d27927b3534571e0de5a9f7f16a7ae8837b8c8ee15b7088254917405d"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-01-image2-reference-swap"
    after: "48fd33ef61b31dbd6624af917ab5bcc89bc2ba10da84c789e6dd71d6c339510a"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-01-image2-reference-swap"
    after: "65fa99d486a4bd44f0129ce8a80ff4849938346e5d5c8a07296d7a22700a6767"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有 Image2 任务事件仍然有效。GPT Image 2 仍使用 modelV2。GPT Image 2.5 与 Sunburst 仍使用 model。Nano Banana 2.1 的选择写入 modelV3。含 nano-banana-2.1 的参考列表写入 referenceModelsV3。含 gpt-image-2.5 且不含 nano-banana-2.1 的列表仍写入 referenceModelsV2。其余列表仍写入 referenceModels。当前读取方按最新的已有字段归一。旧读取方忽略这些可选字段，仍能展示主结果。事件保持 ignorable，SESSION_FORMAT_VERSION 仍为 V4。image2_history 域保持版本 3，并在旧 id 之外接受新 id。

<a id="verification"></a>
## 验证

本工作区的检查钩子拦截了本地 vitest，因此这里没有执行聚焦的 Image2 测试。后续 /dsh-check 负责 verify-persistence-changes、verify-entitlement-catalog 与 verify-client-ui-i18n。

<a id="dev-note"></a>
## 开发备注

无。
