---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-03-video-generation

[English](2026-10-03-video-generation.md) | 中文

## 概述

为直接生成视频在 Session 日志中增加完整检查点。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-03-video-generation
baseline: false
changes:
  - root: "event:video/generation"
    previous: null
    after: "c7ae247e249016049b46fe889e21079d9e8f11fedf0cd2e177153bb1335d504b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有 Session 事件保持不变。新增 video/generation 事件要求读取方认识；不支持此事件的 harness 会拒绝这些历史记录。V4 事件封套保持不变，因此新增事件不要求提高写入版本。持久附件引用授权视频下载，临时厂商 URL 不持久化。

<a id="verification"></a>
## 验证

针对性直接视频测试覆盖成功、厂商失败、取消、卸载等待终止和遗留任务恢复。默认 Web 组合回放仅含视频的 Session，不创建模型 Turn 即可直接生成，并在刷新后保留下载。TypeScript 与 Python SDK 测试保留相同检查点数据。

<a id="dev-note"></a>
## 开发备注

无。
