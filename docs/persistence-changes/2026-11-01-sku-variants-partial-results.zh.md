---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-01-sku-variants-partial-results

[English](2026-11-01-sku-variants-partial-results.md) | 中文

## 概述

记录可回放的 SKU 分款模型输入，以及可选的逐图主图生成结果。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-01-sku-variants-partial-results
baseline: false
changes:
  - root: "event:productPipeline/job-settled"
    previous: "2026-10-14-cloud-product-main"
    after: "ef0dbed420a55f0c426ad1e10f21c75d06ad59ac173146b32301253c17fdcfb4"
    decision: same-version
  - root: "event:productPipeline/sku-input"
    previous: null
    after: "e12ae8fee25c5495dba0c96926bf95d1aa38f779f3ba4c554ba9e8dd11604816"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

main 为可选字段，已有 job-settled 事件继续有效；缺少该字段时，读取方不推断尝试次数或重试许可。新的 sku-input 事件使用独立判别值，当前读取方校验附件引用，旧读取方可拒绝无法识别的必读事件，不会把它解释为另一种事件。不替换已提交的 Session 代际。已有商品任务字段含义不变，新冻结的 SKU 预算与尝试计数均为可选。

<a id="verification"></a>
## 验证

SKU 分类器测试 18 个通过。SKU 发布与恢复集成测试 5 个通过，包含原图归属缺失时拒绝及保留已发布文件。后端及工具测试 62 个通过。客户端包测试 84 个通过，覆盖缺少 main 元数据的历史结果和仅包含明确可安全重试失败图的请求。

<a id="dev-note"></a>
## 开发备注

无。
