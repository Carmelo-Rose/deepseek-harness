---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-06-image2-gpt-image-2-6-reference

[English](2026-11-06-image2-gpt-image-2-6-reference.md) | 中文

## 概述

用可选的 referenceModelsV4 记录 GPT Image 2.6 参考结果，并在可选的任务请求 referenceModels 列表中接受该 id。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-image2-gpt-image-2-6-reference
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "d5b0c3b4dcce820fe86d3a26b4494cfdadecde0dd9069bba6846da46bfa18328"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "3554869c109f87f3e2cf8db066f8c1d584869cfdaf498276f765f8c8ae092ca4"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "f394021c2fea91e746d1a441cac25b7ebbcab61afb86da0576a03ca840730bcd"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有 Image2 任务事件仍然有效。含 gpt-image-2.6 的参考列表写入可选的 snapshot.referenceModelsV4。含 nano-banana-2.1 且不含 gpt-image-2.6 的列表仍写入 referenceModelsV3。含 gpt-image-2.5 且不含这两个 id 的列表仍写入 referenceModelsV2。其余列表仍写入 referenceModels。当前读取方在 referenceModelsV4 存在时采用它，否则依次采用 referenceModelsV3、referenceModelsV2、referenceModels。较旧读取方不读取 referenceModelsV4，仍能从不变的模型字段展示主结果槽位。可选的请求回显 referenceModels 可以包含 gpt-image-2.6；较旧事件不含该 id，当前读取方两种都接受。展示主结果不依赖识别每一个请求回显 id。这些事件保持可忽略。SESSION_FORMAT_VERSION 不变。image2_history 域保持版本 3，并在参考模型列表中接受 gpt-image-2.6；较旧行仍然合法。

<a id="verification"></a>
## 验证

image2-mode.spec.ts、entitlements.spec.ts、image2-shutdown.spec.ts、composer.client.spec.tsx、entitlements.client.spec.ts、subjects.client.spec.ts 与 gen-entitlement-catalog.spec.ts 的 vitest 运行通过（288 个测试）。gen-entitlement-catalog --check 报告目录已是最新。verify-translation-pairing 报告 image2-mode 与 ui-image2 的 README 配对一致。pnpm run build:artifacts 与 pnpm run build:check 通过。浏览器、组装后的 web 快照和真实厂商 e2e 未运行。

<a id="dev-note"></a>
## 开发备注

无。
