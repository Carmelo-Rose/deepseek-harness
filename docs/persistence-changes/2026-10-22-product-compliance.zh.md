---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

新增商品检测请求与响应审计事件及报告摘要事件，并记录 JSON 对象响应模式、审计输入中可选的关闭思考标记、可选的批次计数与原因，以及可选的逐商品名称、生命周期状态、要改数、需确认数和失败原因。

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
    after: "fd74d2e0abb6787baa67aa439a39bffc5dbbfa26cb8076bb99671084edeae897"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。检测输入审计中的 responseFormat 与 disableThinking 在读取时可缺省：缺失表示未记录该值，绝不推断已使用 JSON 对象模式或已关闭思考。当前写入方在发送请求前保存实际响应模式与思考决策。报告计数、原因和 items 同样可选：缺失表示未记录，不代表检查无问题或整批完成。逐商品 items 保留原商品标识；空的内部资料占位不计入需确认数。旧读取方忽略不认识的字段；当前读取方对没有 items 的发布记录仅显示批次摘要。事件判别字段和写入版本均不变。凭据和人工登录内容仍不进入审计。

<a id="verification"></a>
## 验证

node node_modules/vitest/vitest.mjs run packages/media/ui-product-compliance/tests/publication.client.spec.ts：4 通过，覆盖没有 items 的发布记录随后接收逐商品进度并保留同一张卡片。product-compliance-materials 录制会话的定向刷新和只读回放各通过一次。TypeScript SDK 商品检测投影：2 通过。Python SDK 商品检测投影：2 通过。两个 SDK 的旧版路径均省略 items。node node_modules/tsx/dist/cli.mjs scripts/persistence-changes.ts --check --json：79 个根类型与 30 条历史记录一致。

<a id="dev-note"></a>
## 开发备注

无。
