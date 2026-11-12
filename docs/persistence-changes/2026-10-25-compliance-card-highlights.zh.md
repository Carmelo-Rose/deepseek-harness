---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-25-compliance-card-highlights

[English](2026-10-25-compliance-card-highlights.md) | 中文

## 概述

为已发布的产品合规报告卡片增加可选的分商品问题摘要。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-25-compliance-card-highlights
baseline: false
changes:
  - root: "event:productCompliance/report-published"
    previous: "2026-10-22-product-compliance"
    after: "0d294bb9cffea558a9dcf687fcde500d500af14f375f433db71e1f47bc7de81d"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。highlights 为可选字段，旧发布中没有该字段；卡片把缺失视为没有点名问题，也不会因缺失判定商品无问题。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/product-compliance/tests/service.spec.ts：64 个测试通过。

<a id="dev-note"></a>
## 开发备注

无。
