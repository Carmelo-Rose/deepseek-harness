---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-03-product-compliance-temperature

[English](2026-11-03-product-compliance-temperature.md) | 中文

## 概述

在商品违禁检测的模型输入审计事件中记录可选的采样温度。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-product-compliance-temperature
baseline: false
changes:
  - root: "event:productCompliance/model-input"
    previous: "2026-10-22-product-compliance"
    after: "a5e429ec56dcd335adf5b68c901e8f62810533dec5fcb69d30478da2641aa4fb"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效：该字段可选，缺失表示请求使用了服务商的默认温度。Host 不会回读此审计事件来驱动检测；它仅用于审计，SDK 投影时不解释模型设置，因此旧读取方把这个额外的可选成员视为未使用的审计数据。

<a id="verification"></a>
## 验证

由 packages/media/product-compliance/tests/detector.spec.ts 的“sends and records the configured sampling temperature only when one is set”用例覆盖；写入本记录时尚未执行。

<a id="dev-note"></a>
## 开发备注

无。
