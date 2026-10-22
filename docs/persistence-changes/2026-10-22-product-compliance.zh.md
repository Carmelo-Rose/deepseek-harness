---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-22-product-compliance

[English](2026-10-22-product-compliance.md) | 中文

## 概述

新增商品检测请求与响应审计事件，以及报告摘要事件。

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
    after: "3664c9c985af5321655cdfbb7fc7e1bb0a6eceb3c844f2dab187f5e3c5f9b34e"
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

已有事件及其含义保持不变，每项新增事件都有独立的类型判别值。当前读取方保留这些事件，两个 SDK 均投影它们。不了解这些必需事件类型的旧读取方会拒绝读取，不会将其解释为已有事件；写入版本仍为 V4。审计输入包含不可变素材引用和实际模型请求字段，不包含凭据或人工登录内容。

<a id="verification"></a>
## 验证

真实 Loader 服务测试的七个用例通过，覆盖素材归属、模型输入输出、报告查询、取消、继续及关闭。商品检测录制会话通过无密钥回放。TypeScript 和 Python SDK 对三种新事件的投影测试均通过。浏览器测试验证登录页及其输入不会进入检测素材。

<a id="dev-note"></a>
## 开发备注

无。
