---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-01-image2-model-v2-event-fields

[English](2026-10-01-image2-model-v2-event-fields.md) | 中文

## 概述

为 Image2 作业事件添加可选扩展模型字段，用于记录 GPT Image 2 选择。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-01-image2-model-v2-event-fields
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "c62cfe660c92625a934198eecea556530f55cdd0cfcfe67d03dcd3123537f6f4"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "3c6d29d8a629e774f062a899f0690ec5e7efed56ef3acddf5ac0ddfb6d79ff68"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "e01785235885d9990681199fb1a9638d92ca0aed0b8913d9cee9f840269680e5"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

原有 model 字段的取值范围保持不变。GPT Image 2 写入作业和槽位检查点的可选 modelV2 字段；不认识这些字段的读取方仍可读取作业事件并显示生成结果，但不会显示新增模型名称。事件仍可忽略，Session 格式版本不变。

<a id="verification"></a>
## 验证

pnpm run gen-entitlement-catalog、pnpm run gen-persistence-catalog 与 pnpm run verify-persistence-formats --write 已完成。Image2 客户端和模式定向测试已通过。

<a id="dev-note"></a>
## 开发备注

无。
