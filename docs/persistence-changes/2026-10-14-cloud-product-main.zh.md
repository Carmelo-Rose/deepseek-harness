---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-14-cloud-product-main

[English](2026-10-14-cloud-product-main.md) | 中文

## 概述

增加必读云端输入、主图计划和商品终态事件，扩展商品范围，并引入商品恢复及幂等权益计量 domain。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-14-cloud-product-main
baseline: false
changes:
  - root: "event:productPipeline/cloud-input"
    previous: null
    after: "f7b6e0364117953c50eb65eb1fef17f005d58932119a51a396429b2ea2634c4b"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: "2026-09-30-product-parameter-snapshots"
    after: "625eaecaefd33dbb517493022adc97a5c0fd027cdac1a27d04af8786f85e7462"
    decision: same-version
  - root: "event:productPipeline/job-settled"
    previous: null
    after: "ba23ecf2b69238f3910a2bdc4adfb8eb27b9883be101036085fc6600ab6b1989"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-09-30-product-parameter-snapshots"
    after: "0d25ba511c805a814852b57e053ef23edb3da58d17c0af0d91e1b0efba64cd9d"
    decision: same-version
  - root: "event:productPipeline/main-plan"
    previous: null
    after: "bd4ebe5a542ca852b9badc97c4fa33ddd8bcc95e27607c0fb55dd25563bbb005"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有 job-start、job-end 含义及历史 Session 代际保持不变，当前读取器仍接受已有记录。新模型输入与终态使用新的必读事件判别符，旧事件词表读取器会拒绝 Session，而不会误解新来源或范围。商品任务与权益计量各使用新的 v1 domain。计量提供者首次创建时只读复制旧用量并保留旧文件字节；旧部署看不到后续余额，回退前要求核对。已发布冻结 schema 与迁移没有覆盖。

<a id="verification"></a>
## 验证

商品、生图、权益、任务及受影响消费者的源代码平面定向 Vitest 共 385 个测试通过。真实 Loader 组合覆盖接单响应丢失、原任务 ID 恢复、原生附件恢复、单项服务重载及交付记录提交故障；提供者及当前事件准入检查共 36 个测试通过。现有 JSONL 准入拒绝未知必读记录且不截断。交付主图字节与完成确认均核对持久记录。

<a id="dev-note"></a>
## 开发备注

无。
