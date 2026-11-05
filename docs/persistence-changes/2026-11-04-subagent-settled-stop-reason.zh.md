---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-04-subagent-settled-stop-reason

[English](2026-11-04-subagent-settled-stop-reason.md) | 中文

## 概述

为 subagent-settled 消息来源新增可选的 stopReason，让子代理结束通知记录确切的终止原因。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-04-subagent-settled-stop-reason
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "24a1c65d9ac138dd28633c1bd138a13bc43fe7c63c0dd3c59ffe477a25701030"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "0b6b9bbe8fc2494c2f48a50bd2e3f7ddfb4b86861775c7d9b33835fba143b3e7"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "62659318354a4993463e89908f00b51b1744840adc13a72784bfe3996d915e6e"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "52c11917fd6c13bb6eab7c8a6876114bcfa7c5f1bcbc03f35ad60148902fba28"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧记录与读取方仍然有效：该字段可选，历史通知不携带它，读取方把缺失视为未知而不是某个具体终止原因。写入方始终记录该字段，其取值为封闭的终止原因联合，因此缺失不会被误读为其他原因。无需变更 Session 格式版本。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/subagent/subagent/tests/continuation-messages.spec.ts：14 个测试通过。

<a id="dev-note"></a>
## 开发备注

无。
