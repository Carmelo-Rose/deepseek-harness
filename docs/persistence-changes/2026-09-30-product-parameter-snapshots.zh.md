---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-09-30-product-parameter-snapshots

[English](2026-09-30-product-parameter-snapshots.md) | 中文

## 概述

在商品套图任务的开始和结束事件中记录可选的用户确认参数快照。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-09-30-product-parameter-snapshots
baseline: false
changes:
  - root: "event:productPipeline/job-end"
    previous: "2026-09-15-fork-media-events"
    after: "2a0016652b34c724aa1f0d5de9b4bd31a9a664508e787952bcf5d6e6d51a5e86"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-09-15-fork-media-events"
    after: "76f25ae643da9b812cee13c47ff9b8c8aaa0a856f3aee1c890c9e702e13b204d"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

parameters 为可选字段，已有 V4 记录仍有效。缺失表示该次请求没有提供参数快照，不允许读取当前历史或推断商品事实；不需要改变 Session 格式版本。

<a id="verification"></a>
## 验证

任务接纳测试验证调用方修改对象后仍记录冻结的参数快照；参数历史测试覆盖持久化、去重和恢复，五字段表单测试覆盖确认和保存失败。

<a id="dev-note"></a>
## 开发备注

无。
