---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-12-image2-layer-tasks

[English](2026-12-12-image2-layer-tasks.md) | 中文

## 概述

记录图层拆分任务，并用尝试编号关联已完成的图层组。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-12-image2-layer-tasks
baseline: false
changes:
  - root: "event:image2/layer-task"
    previous: null
    after: "8ff571d3db2142d31fb78959b6c1abd88fd7ef816207e279ea8b59307d4434c4"
    decision: same-version
  - root: "event:image2/layers"
    previous: "2026-12-09-image2-native-layers"
    after: "16dc3f32c743fbe8c0990cc1b002680df9a0170bd06b460fee5f476788071f68"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增任务事件可以忽略。旧版读取器跳过它后仍能显示已完成的图层组。新版读取器将缺少尝试编号的图层组作为独立结果展示。回放不会调用供应商。

<a id="verification"></a>
## 验证

已补充恢复和重试测试。按本机要求未运行检测。

<a id="dev-note"></a>
## 开发备注

无。
