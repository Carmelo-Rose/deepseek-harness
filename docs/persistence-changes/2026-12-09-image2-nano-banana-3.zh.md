---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-09-image2-nano-banana-3

[English](2026-12-09-image2-nano-banana-3.md) | 中文

## 概述

记录任务和重试槽位使用的 Nano Banana 3 模型选择。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-nano-banana-3
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-21-image2-each-image-slots"
    after: "a247cb035db35161a03fa2ed995f0690e7c6f53321205b4b2de3196f72370092"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-21-image2-each-image-slots"
    after: "4acc8324bd41eaffb8047f1b620d658978adc865fed190c4ffad0b84c7e4d160"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-21-image2-each-image-slots"
    after: "3eb6bb5b4e0ced254b62ee882a04e1ca9417bc9506ef206ba528b6d6f3a08f9a"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

Image2 将 Nano Banana 3 的 1K、2K 和 4K 选择写入可选的 modelV6 字段。当前读取方仍接受原有模型字段，并从 modelV6 恢复新模型选择。旧读取方会省略这些任务或覆盖槽位的模型选择，仍可显示提示词和结果。Session 格式保留版本 4。Image2 历史和已存模板的现有版本接受新模型选择。

<a id="verification"></a>
## 验证

Image2 任务和重试槽位测试以及联合参考 Session 夹具覆盖新模型选择。本次未运行测试，也未提交真实厂商请求。

<a id="dev-note"></a>
## 开发备注

无。
