---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-15-image2-reference-subset

[English](2026-10-15-image2-reference-subset.md) | 中文

## 概述

记录 Image2 任务请求的可选参考模型子集。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-15-image2-reference-subset
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "855b7e9e297aecfc9ef3332feb562f8aa04e1b23b3870c3e998de41574f0c06c"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "425fe3bc88309cb0acf1536c500b9f6830b21116056d7ad6ebb2e5a93409e2a6"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "857d38a68c5c80eff2e499e8222991c3a5cbcfd0f057233ea4cb1ca265c00500"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧事件没有该清单，仍按原有的适用模型全选处理。新读取方保留显式空清单。旧读取方忽略新增的可选请求回显，仍按持久化结果快照展示；重新生成取历史行，不取会话事件。

<a id="verification"></a>
## 验证

按用户要求，开发阶段未运行验证；定向回放与兼容性评审待后续授权。

<a id="dev-note"></a>
## 开发备注

无。
