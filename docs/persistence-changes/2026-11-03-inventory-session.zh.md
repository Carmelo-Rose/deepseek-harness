---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-03-inventory-session

[English](2026-11-03-inventory-session.md) | 中文

## 概述

新增浏览器本地库存核对提交及结果的 Session 事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-inventory-session
baseline: false
changes:
  - root: "event:inventory/reconciliation"
    previous: null
    after: "11c33dd3562ae97021f7370cf14e1828c7351139e8efbb98dde1a47234954529"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有 Session 保持可读。不认识新必需事件的旧读取器会拒绝打开该 Session，避免遗漏记录。工作簿字节留在浏览器。

<a id="verification"></a>
## 验证

3080 测试主机的两项 Web 端到端测试通过，包含 Session 回放，九项会话列表测试通过。实际浏览器验收核对了工作簿下载和零文件上传。

<a id="dev-note"></a>
## 开发备注

无。
