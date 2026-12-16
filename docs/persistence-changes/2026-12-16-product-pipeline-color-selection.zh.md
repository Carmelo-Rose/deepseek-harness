---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-16-product-pipeline-color-selection

[English](2026-12-16-product-pipeline-color-selection.md) | 中文

## 概述

为 product-pipeline 任务事件增加可选的配色字段：productPipeline/job-start 及其 productPipeline/job-end 扩展子类型上的 colors，productPipeline/job-settled 上的 hasColors，以及 productPipeline/cloud-input 上的 structureHash、colorReference 和 colorHash。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-product-pipeline-color-selection
baseline: false
changes:
  - root: "event:productPipeline/cloud-input"
    previous: "2026-10-14-cloud-product-main"
    after: "f9093706213e6c5016ab877697e339a9d03230583eb49924cba88dd0d3ccae1d"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: "2026-10-14-cloud-product-main"
    after: "74dff41ee8135e7bf1bf0e67003603d444dbe4341ef84e13208c450f5efa8084"
    decision: same-version
  - root: "event:productPipeline/job-settled"
    previous: "2026-11-01-sku-variants-partial-results"
    after: "d17b47fcb0ceaba5b0388d3dc0d5bee19ed20059f8b4255b1cac81dd703b87c7"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-10-14-cloud-product-main"
    after: "5f6e49e0cddf0e7ffc148f88c682a32fd2fd345fd2a622ee7e5439b2e6b716c6"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效：新增字段均为可选，历史事件不包含它们。读取方在字段缺失时保持原有行为：job-start 与 job-end 将缺少 colors 视为自动配色；job-settled 在缺少 hasColors 时不显示结果卡的指定颜色重做入口；cloud-input 在缺少 structureHash、colorReference 和 colorHash 时保持原先基于 sourceHash 的单参考图身份。新记录只在原有字段之外追加可选属性；旧读取方忽略未知的可选事件属性，行为保持不变。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/product-pipeline/tests/cloud-main.spec.ts packages/media/product-pipeline/tests/product-jobs.spec.ts packages/media/product-pipeline/tests/product-pipeline-remote.spec.ts packages/media/product-pipeline/tests/colors.spec.ts packages/media/product-pipeline/tests/product-pipeline.spec.ts packages/media/product-pipeline/tests/product-job-migration.spec.ts：102 项测试通过。pnpm --silent run verify-persistence-changes：ok。

<a id="dev-note"></a>
## 开发备注

无。
