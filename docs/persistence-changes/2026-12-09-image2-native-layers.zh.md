---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-09-image2-native-layers

[English](2026-12-09-image2-native-layers.md) | 中文

## 概述

记录已完成的 Image2 图层拆分，包括源图、有序图层附件和供应商。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-native-layers
baseline: false
changes:
  - root: "event:image2/layers"
    previous: null
    after: "879dd8068190ae64277b6d13594115138bbd5c1f41d0b54d1183325d06309bbb"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增事件可忽略。已有会话无需包含图层事件，仍能回放。旧版读取器可跳过图层结果，会话消息与原有任务保持原义。

<a id="verification"></a>
## 验证

按用户要求跳过本地测试和检测，待服务机验收。

<a id="dev-note"></a>
## 开发备注

无。
