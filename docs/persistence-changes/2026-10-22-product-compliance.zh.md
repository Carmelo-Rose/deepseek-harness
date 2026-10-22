---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

新增商品检测请求与响应审计事件及报告摘要事件，并记录当前检测请求使用的 JSON 对象响应模式。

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
    after: "2d984f54be4c8ef06cb7da7dc05bfaeb77617ec4571120f8b1f0ff9b0cdebf0f"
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

已有事件及其含义保持不变。每项新增事件都有独立判别值；不了解这些必需事件类型的旧读取方会拒绝读取，不会将其解释为已有事件。写入版本仍为 V4。检测输入审计中的 responseFormat 在读取时可缺省，因此早期记录仍有效：缺失表示未记录该模式，绝不推断已使用 JSON 对象模式。当前写入方始终在发送请求前保存实际响应模式。两个 SDK 原样保留当前和早期输入记录，不补造缺失字段。凭据和人工登录内容仍不进入审计。

<a id="verification"></a>
## 验证

检测引擎、真实 Loader 服务及 TypeScript SDK 的聚焦测试共 32 个用例通过。HTTP 请求断言覆盖两个阶段的 JSON 对象模式审计及带坐标的文字观察；多个 JSON 对象、空值坐标框、未知观察类型和无依据证据仍被拒绝。商品检测录制会话刷新及无密钥回放通过。Python SDK 投影的两个用例通过，覆盖当前审计与缺少 responseFormat 的早期审计。

<a id="dev-note"></a>
## 开发备注

无。
