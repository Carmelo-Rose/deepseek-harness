---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-23-luopan-picks-published

[English](2026-11-23-luopan-picks-published.md) | 中文

## 概述

新增普通事件类型 `luopan/picks-published`：由 luopan-report host 插件发布到每日 `luopan-picks-<日期>` 任务中的一张推荐卡，携带 `picks.db` 固化批次的坐标（batchId、pickId、品类、来源、日期、导入时间、榜单窗口）与计数（总行数、各结论行数、该品类当天第几版表）；推荐行本身留在 `picks.db`。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-luopan-picks-published
baseline: false
changes:
  - root: "event:luopan/picks-published"
    previous: null
    after: "f3cddd40555731052e72e9e217c538f8abc8a97c162bd41dc1b34e8c64055b4c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录保持有效：本次只是追加一个新的普通事件类型，未改动任何既有类型，旧日志回放结果不变。旧读者在新日志中遇到未知类型时按标准的已知类型契约处理；该类型不改变信封或头部，除显式订阅它的 `luopanPicks` 投影和推荐聊天卡片外无回放期行为。

<a id="verification"></a>
## 验证

pnpm run gen-persistence-catalog 已重生成 known-event-types.ts 与双语目录，`luopan/picks-published` 在册；tsc -b packages/experimental/luopan-report 通过；vitest packages/experimental/luopan-report（投递、重复投递幂等、卡片数据鉴权）与 packages/experimental/ui-luopan-report（卡片回放与渲染）通过。完整 doc-sync 与门禁由维护者运行。

<a id="dev-note"></a>
## 开发备注

无。
