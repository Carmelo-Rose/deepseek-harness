---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-13-logo-removal-card

[English](2026-11-13-logo-removal-card.md) | 中文

## 概述

新增必读会话事件 productPipeline/logo-removal，记录一批去 logo 的结果。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-logo-removal-card
baseline: false
changes:
  - root: "event:productPipeline/logo-removal"
    previous: null
    after: "b6bb53444d27bd05a239715a86041dcbd62eed39fe72f935312472e6668f651e"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

会话格式版本不变。含有该事件的日志会被旧读取方拒绝，而不是丢掉这张卡片。不含该事件的日志仍可读取。该事件只在输入框自动提交成功后追加，不是模型输入。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/product-pipeline/tests/logo-removal.spec.ts packages/media/ui-product-pipeline/tests/logo-removal.client.spec.tsx：2 个文件、41 个测试通过。pnpm exec tsc -b packages/media/product-pipeline packages/media/ui-product-pipeline packages/media/ui-product-compliance：退出码 0。

<a id="dev-note"></a>
## 开发备注

无。
