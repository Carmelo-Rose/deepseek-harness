---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

新增商品检测请求与响应审计事件及报告摘要事件，并记录 JSON 对象响应模式、审计输入中可选的关闭思考标记，以及报告摘要中可选的要改数、需确认数、失败商品数和原因。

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
    after: "7afa66b44fdbb7b9c997ebaa025c1450cdcb93bbe38425113fefb3db32d188aa"
    decision: same-version
  - root: "event:productCompliance/model-output"
    previous: null
    after: "ba91f60a824033c63907e2bccb6390cc89e59ee404e1ac1840700cb66b641f7b"
    decision: same-version
  - root: "event:productCompliance/report-published"
    previous: null
    after: "6f2a78ced66c714442f869991a8e3976557a3f3c1fdcf86c0c11be91b1978ecf"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。检测输入审计中的 responseFormat 与 disableThinking 在读取时可缺省：缺失表示未记录该值，绝不推断已使用 JSON 对象模式或已关闭思考。当前写入方在发送请求前保存实际响应模式与思考决策。报告摘要中的新增计数与原因同样可选：缺失表示未记录，不代表检查无问题或整批完成。旧读取方忽略不认识的字段。事件判别字段和写入版本均不变。凭据和人工登录内容仍不进入审计。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/product-compliance/tests：211 通过、2 跳过。pnpm exec vitest run packages/media/ui-product-compliance/tests：84 通过。pnpm run build:check：Host 与 Client 聚合检查通过。TypeScript SDK 商品检测投影：2 通过。Python SDK 商品检测投影：2 通过。记录后 pnpm run verify-persistence-changes 与 pnpm run verify-config-catalog 通过。

<a id="dev-note"></a>
## 开发备注

无。
