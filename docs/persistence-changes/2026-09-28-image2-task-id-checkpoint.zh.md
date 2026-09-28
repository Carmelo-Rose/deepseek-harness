---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-09-28-image2-task-id-checkpoint

[English](2026-09-28-image2-task-id-checkpoint.md) | 中文

## 概述

在 Image2 作业进行中的检查点中持久化已被供应商接受的任务 ID。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-09-28-image2-task-id-checkpoint
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-09-23-image2-reference-models"
    after: "c471529a51c23bb37620eb24af718dfe5af8f966fd6039d293e9ecfc8c88bb3a"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-09-23-image2-reference-models"
    after: "831b83c322dcb01fe260137433c73cd7cfcedceb06ba464a8c399fa087629277"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-09-23-image2-reference-models"
    after: "76340a594317220a8963790d34a456d1d84cf895a4433a8722118fd432bb5ce7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

taskId 字段均为可选，因此不含这些字段的既有 Image2 作业事件仍然有效。恢复读取方使用检查点中的 ID，在进程重启后继续轮询已被接受的任务，而不再次提交生成请求。Session 信封和结构化格式保持不变；无需提升版本。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/image-generation/tests/image-generation.spec.ts packages/media/image-generation/tests/slot-result.spec.ts packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/split-detect.spec.ts packages/media/image2-mode/tests/split.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts：145 个测试通过。

<a id="dev-note"></a>
## 开发备注

无。
