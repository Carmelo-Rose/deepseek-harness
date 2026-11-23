---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-22-video-agnes

[English](2026-11-22-video-agnes.md) | 中文

## 概述

为 video/generation-v2 检查点增加 2k 分辨率，使 Agnes Video 2.5 任务能记录其输出参数。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-22-video-agnes
baseline: false
changes:
  - root: "event:video/generation-v2"
    previous: "2026-11-18-video-models"
    after: "40f3eb6b06c4b96a185ccfdd09a4fdbdbc8ce0399799e503cde6b7f341f39e57"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

本次只扩大分辨率联合类型。此前写入的 video/generation-v2 载荷仍符合新类型，新读取方无需改动即可读取已有日志。此前构建的读取方只会拒绝分辨率为 2k 的检查点，而这种检查点只有在新版写入方运行 Agnes 任务后才会出现。不改写任何数据，格式版本不变。

<a id="verification"></a>
## 验证

源码单测覆盖 Agnes 2k 准入与 4–12 秒边界（packages/media/tool-generate-video/tests/tool.spec.ts）。已用 gen-persistence-catalog 重新生成持久化目录。未对已存日志做回放验证。

<a id="dev-note"></a>
## 开发备注

无。
