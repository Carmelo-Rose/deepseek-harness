---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# Image2 与产品管线任务事件

[English](2026-09-15-fork-media-events.md) | 中文

## 概述

将本 fork 的 Image2 与产品管线任务事件记录为新的持久化根：`image2/job-start`、`image2/job-progress`、`image2/job-end`、`image2/split`、`productPipeline/job-start` 与 `productPipeline/job-end`。每个事件携带稳定的任务标识，以及浏览器用来渲染任务卡片与工作区历史的运行快照；没有任何既有根发生变化。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-09-15-fork-media-events
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: null
    after: "7a6ea33ca46dd368588c3ff86a1c53545156041046c0f452df6f8d6344a18147"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: null
    after: "35054327c94e07c75ae14d3e4ef849b47c7a5aacc5d736092f4af5a3357e1367"
    decision: same-version
  - root: "event:image2/job-start"
    previous: null
    after: "f0a055b2aa15092d9f5d84fbf691af5774af914007408a942e2fc7321b2e6557"
    decision: same-version
  - root: "event:image2/split"
    previous: null
    after: "6f502dcd99bbb0b2fcd41cece5ff250e5dd2e1525ef0a1656f08a8971f9570e1"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: null
    after: "8326830f28a9becd260d280f70c013b838344141e008df73dd44eff450457f7e"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: null
    after: "4f10491fa2baa4840767234a0fd24a9b519dcb1292758c083428a1aecd15d55c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

每条转换都是新增根、没有前驱，因此既没有收窄也没有重塑任何既有 schema，Session 写入版本保持不变。这些插件出现之前写下的日志读起来与从前完全一致。这六个类型在本仓库中声明，因此始终属于该构建的已知事件词汇（`packages/core/session/src/known-event-types.ts`）；即使某个组合没有挂载 media 插件，它仍能重建包含这些事件的日志。

<a id="verification"></a>
## 验证

运行 `pnpm exec tsx scripts/gen-persistence-catalog.ts` 从当前源码重新生成清单，运行 `pnpm exec tsx scripts/persistence-changes.ts --record 2026-09-15-fork-media-events --decision same-version` 编写本记录及其 schema 快照，并运行 `pnpm run verify-persistence-changes` 确认工作树与历史一致。

<a id="dev-note"></a>
## 开发备注

无。
