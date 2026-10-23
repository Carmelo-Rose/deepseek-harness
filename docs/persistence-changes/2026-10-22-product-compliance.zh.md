---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

为商品检测请求审计增加可选的提供方推理设置；启用时保留实际请求选项。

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
    after: "821f817bbd140ea398314daaf0292b219085e9ea7ad89d0f5dc0ff428f633622"
    decision: same-version
  - root: "event:productCompliance/model-output"
    previous: null
    after: "ba91f60a824033c63907e2bccb6390cc89e59ee404e1ac1840700cb66b641f7b"
    decision: same-version
  - root: "event:productCompliance/report-published"
    previous: null
    after: "484e290e8f2a62c04ad8f8ad5067991497417267f6e1335293560e3f211e348b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有 model-input 事件仍然有效，因为 thinking 字段为可选。新读取方将其缺失解释为使用提供方默认值，不会推断已禁用推理。字段存在时只记录请求选项，不会触发已存请求重放。读取早期商品检测事件声明的读取方可忽略此可选 JSON 属性而不改变事件含义；早于该事件判别值的读取方本就会拒绝不支持的事件。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/product-compliance/tests/config.spec.ts packages/media/product-compliance/tests/detector.spec.ts packages/media/product-compliance/tests/taobao-policy.spec.ts packages/media/product-compliance/tests/taobao.lifecycle.spec.ts：91 个测试通过。Detector 断言确认默认不写入此字段，且启用时请求体与持久化输入审计一致。

<a id="dev-note"></a>
## 开发备注

无。
