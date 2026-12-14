---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-13-image2-layer-instruction

[English](2026-12-13-image2-layer-instruction.md) | 中文

## 概述

为 Image2 图层任务事件增加可选 instruction，用于记录本次拆分实际发送的调用方说明。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-13-image2-layer-instruction
baseline: false
changes:
  - root: "event:image2/layer-task"
    previous: "2026-12-12-image2-layer-tasks"
    after: "6c628f1fa4049ffd581df672116ed2af95d48634d782397cef181f122c77c822"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。读取方将缺失的 instruction 视为包装前的拆分，并重发原先的英文供应商指令。新记录带上说明；旧读取方可忽略这个未知的可选字段。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/image2-mode/tests/image2-mode.spec.ts -t 'layer|instruction'：12 项测试通过。pnpm exec vitest run packages/media/image-generation/tests/image-generation.spec.ts -t 'Grsai layer'：3 项测试通过。

<a id="dev-note"></a>
## 开发备注

无。
