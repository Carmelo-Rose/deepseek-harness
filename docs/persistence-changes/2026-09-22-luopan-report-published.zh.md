---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-09-22-luopan-report-published

[English](2026-09-22-luopan-report-published.md) | 中文

## 概述

新增普通事件类型 `luopan/report-published`：由 host 侧投递插件发布到每日报告任务中的一张罗盘报告卡，携带采集端固化批次的坐标（batchId、reportId、线路、日期、执行时间、轮次列表）与摘要统计（异动数、类目覆盖、一级类目分布、是否含积压、scope 前缀）。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-09-22-luopan-report-published
baseline: false
changes:
  - root: "event:luopan/report-published"
    previous: null
    after: "dc8128b0e258b5ac2d49da6c2281f6e1c8009b795866ec9a903782a3e9cc9bed"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录保持有效：本次只是追加一个新的普通事件类型，未改动任何既有类型，旧日志回放结果不变。旧读者在新日志中遇到未知类型时按标准的已知类型契约处理；该类型不改变信封或头部，除显式订阅它的投影外无回放期行为。

<a id="verification"></a>
## 验证

pnpm run gen-persistence-catalog 已重生成 known-event-types.ts 与双语目录，`luopan/report-published` 在册；tsc -b packages/experimental/luopan-report 通过（声明方包在合并后的 SessionEventMap 下编译成功）。完整 doc-sync 与门禁由维护者运行。

<a id="dev-note"></a>
## 开发备注

无。
