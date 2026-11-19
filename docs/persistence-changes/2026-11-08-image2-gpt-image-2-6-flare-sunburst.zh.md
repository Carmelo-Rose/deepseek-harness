---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-08-image2-gpt-image-2-6-flare-sunburst

[English](2026-11-08-image2-gpt-image-2-6-flare-sunburst.md) | 中文

## 概述

把 GPT Image 2.6 Flare 与 GPT Image 2.6 Sunburst 的任务选择记录在可选字段 modelV5 上，覆盖任务事件和被重试的槽位。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-08-image2-gpt-image-2-6-flare-sunburst
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "fba457e7526bee0d7534b4ec57361a3688d4a79851d5f5f7057623a6eb38228b"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "b8f4bbc092686afb7717ece61d1eb8f1194b722a07f3ccb2e2abb1248164f109"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "f78bcbb99e2a9ba94bd40f7419c065fccfa9a257292355ae2169668b92d8f1a3"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有的 Image2 任务事件仍然有效。选择 gpt-image-2.6-flare 或 gpt-image-2.6-sunburst 时，选择值写入任务事件数据以及覆盖了任务模型的槽位上的可选字段 modelV5。model、modelV2、modelV3 与 modelV4 保持原有的字面量集合。当前读取方先读 modelV5，没有时依次读 modelV4、modelV3、modelV2 和 model。旧读取方不读 modelV5，因此用了这两个新模型的任务在旧读取方里不显示模型标签，但提示词、比例、张数和各槽位结果仍然保留。这些事件仍然可忽略。SESSION_FORMAT_VERSION 不变。image2_history 域保持版本 3，并原地加宽其模型行；回滚到旧构建时，写有新模型的行会像之前新增模型时一样通过 backup-and-skip 被挪到一旁。

<a id="verification"></a>
## 验证

vitest 运行 image-generation.spec.ts、image2-mode.spec.ts、entitlements.spec.ts、composer.client.spec.tsx、entitlements.client.spec.ts、subjects.client.spec.ts 和 gen-entitlement-catalog.spec.ts 全部通过。gen-entitlement-catalog 已重新生成目录，image2.model 多了这两个取值。未运行浏览器、组装后的 web 快照和真实厂商 e2e。

<a id="dev-note"></a>
## 开发备注

无。
