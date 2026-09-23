---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-09-23-image2-reference-models

[English](2026-09-23-image2-reference-models.md) | 中文

## 概述

为 Image2 任务事件新增可选的参考模型请求设置与检查点。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-09-23-image2-reference-models
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-09-15-fork-media-events"
    after: "629107772ce538e79a0e94d481233f44bb2d2e86a0db7c2fbd23b00950dfc943"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-09-15-fork-media-events"
    after: "f8c82922d20b216ca37a32bcabe56cf263ca0587e6ec4f2d34237228c29d5b2e"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-09-15-fork-media-events"
    after: "cdbb5a7343baa2f56b375c64bd89c1f757b31fb382a0db4dfee252f40522a00b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有 Image2 任务事件仍有效，因为两个字段都是可选的。认识这些字段的重放器可以恢复参考模型进度；较旧构建可以忽略这组可忽略事件。无需更改 Session 格式版本。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts packages/client/ui-image2/tests/composer.client.spec.tsx：130 个测试通过；pnpm run test:snapshot -t image2-reference-models：1 个快照通过。

<a id="dev-note"></a>
## 开发备注

无。
