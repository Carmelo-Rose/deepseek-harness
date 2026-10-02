---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-01-image2-reference-swap

[English](2026-10-01-image2-reference-swap.md) | 中文

## 概述

新增可选的 referenceModelsV2 检查点，用于以 GPT Image 2 为主模型、GPT Image 2.5 为参考的 Image2 任务。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-01-image2-reference-swap
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "03d4e2c3d1987553ef7ede89e929a8afa3aa51d435e0f2c4e4295a9074e6670c"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "5a1d751ef0d65a6a193ecc5fc898c0362c895a3d7a6d13c771757e2f1543a4f0"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "0aeabddf664214baea1c52256ac200d7908553c5b2de34df98ea015c3d6bf750"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

原有 referenceModels 值与模型字面量保持不变。含 GPT Image 2.5 参考的任务只写 referenceModelsV2；当前读取方统一读取两种字段，供展示与重启恢复使用。旧版读取方忽略可选扩展后仍能展示主结果。其他主模型继续写原有 referenceModels 字段。可忽略的 Image2 事件不进入模型上下文，会话写入版本仍为 V4。

<a id="verification"></a>
## 验证

Image2 生成、历史重新生成、权益与客户端组图器的定向测试通过（137 个测试）。image2-reference-models 无密钥快照覆盖两种主模型及其参考检查点；定向 Host/Client TypeScript 构建通过。

<a id="dev-note"></a>
## 开发备注

无。
