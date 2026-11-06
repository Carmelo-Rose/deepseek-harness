---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-06-image2-gpt-image-2-6

[English](2026-11-06-image2-gpt-image-2-6.md) | 中文

## 概述

为 Image2 任务事件增加可选 modelV4，以记录 GPT Image 2.6，并把共享的高清尺寸联合扩展为包含 1K。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-image2-gpt-image-2-6
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-15-image2-reference-subset"
    after: "4f6ddeca5e2788a2f8d74ca013903ec1ddf2bdabf2f4d31e578a2d8d431e8755"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-15-image2-reference-subset"
    after: "323970f1f63c357ef3cbde5404bfcc519aa8708c7256f7bc472c110798db66b5"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-15-image2-reference-subset"
    after: "67ceaa07ec2c12868b5226a41873228bf93ee242655532246110969a7b086c90"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有 Image2 任务事件仍然有效。GPT Image 2 仍使用 modelV2。GPT Image 2.5 与 Sunburst 仍使用 model。Nano Banana 2.1 仍使用 modelV3。GPT Image 2.6 选择使用 modelV4，并且是写入方唯一会以高清 1K 发出的选择。共享的 Image2HdSize 别名也会给较旧的 model、modelV2、modelV3 高清分支以及 snapshot.imageSize 加上 1K。写入方与 isImage2ModelSelection 仍然拒绝除 gpt-image-2.6 以外的 1K，而该模型唯一合法尺寸就是 1K。当前读取方采用最新出现的模型字段。较旧读取方忽略可选的 modelV4。这些事件保持可忽略。SESSION_FORMAT_VERSION 不变。image2_history 域保持版本 3；其行模式仍按各模型的能力表生成，因此其他模型的已存储行仍然拒绝 1K。

<a id="verification"></a>
## 验证

对 image2-mode.spec.ts、entitlements.spec.ts、subjects.client.spec.ts、entitlements.client.spec.ts、composer.client.spec.tsx 与 gen-entitlement-catalog.spec.ts 执行 pnpm exec vitest run，248 项测试通过。pnpm exec tsc -b packages/media/image2-mode --pretty false --force 通过。未运行浏览器与真实供应商 e2e。

<a id="dev-note"></a>
## 开发备注

无。
