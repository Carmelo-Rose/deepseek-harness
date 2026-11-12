---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

新增商品检查请求、响应审计事件和报告摘要事件，包括 JSON 对象响应格式、审计输入上的可选 thinking 关闭标志、可选批次计数与原因，以及可选的单商品名称、生命周期状态、问题数、待确认数、未检测下限、可重试性和失败原因。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-22-product-compliance
baseline: false
changes:
  - root: "event:productCompliance/model-input"
    previous: null
    after: "fdd5284a9862d8739149a05c9da161984c5f2e0eb3047fbac0706b3aff9408b6"
    decision: same-version
  - root: "event:productCompliance/model-output"
    previous: null
    after: "ba91f60a824033c63907e2bccb6390cc89e59ee404e1ac1840700cb66b641f7b"
    decision: same-version
  - root: "event:productCompliance/report-published"
    previous: null
    after: "c3a095ab827f8193502d89a77eb98083600972020f534705ea01832de7ff0bbd"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。检查输入审计中的 responseFormat 与 disableThinking 读取时可选：缺失表示当时未记录，不代表使用 JSON 对象模式或启用了 thinking。当前写入方在发送请求前记录确切的响应模式和 thinking 决策。报告计数、原因和 items 可选：缺失表示当时未记录，不代表结果干净或批次已完成。单商品 items 保留原商品身份；空的内部记录占位符不计入待确认数。单商品的 unchecked 与 retryable 可选：缺失表示当时未记录，读取方把覆盖情况显示为未知或不完整，并且不显示定向续查操作，而不是假定结果干净或不可重试。旧读取方忽略未知字段；新读取方在没有 items 时只显示批次摘要。事件判别字段和写入版本均不变。凭据和交互登录内容仍不写入日志。

<a id="verification"></a>
## 验证

node_modules/.bin/vitest run packages/media/product-compliance/tests packages/media/tool-product-compliance/tests packages/media/ui-product-compliance/tests：473 通过，1 跳过。pnpm run verify-persistence-changes 显示当前根与已记录历史一致。

<a id="dev-note"></a>
## 开发备注

无。
