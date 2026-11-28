---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-21-image2-each-image-slots

[English](2026-11-21-image2-each-image-slots.md) | 中文

## 概述

Image2 任务事件接受 3、5、7 的槽位数和可选的 eachImage 标记，使多张图的普通修改成为一个任务，每张原图一个槽位。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-21-image2-each-image-slots
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-08-image2-gpt-image-2-6-flare-sunburst"
    after: "dcdc68682b93bbb350f7b2693baba1b5c7cca8222a359b8fa0a6aabdf2c28dae"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-08-image2-gpt-image-2-6-flare-sunburst"
    after: "a0ce62116969a147eb1e510ca683971b6fe4b3386636c4a1abfe2343d6c05d3e"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-08-image2-gpt-image-2-6-flare-sunburst"
    after: "af35e395f269ac0e8d1f50af7554e3373de5b58fbfef1cfd51dc78124d21d635"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

这次改动只放宽：已有事件的 variants 都是 1、2、4、6 或 8，且没有 eachImage，当前读取方把它们当作共享参考任务。Image2 任务事件是可忽略的 Session 事件。旧读取方遇到 3、5、7 的 variants 时，只把它当作进度文案和单图布局的槽位总数，槽位本身从快照读取，所以能正确显示该任务；它会忽略未知的 eachImage 字段，该字段只在 Host 重试或重新生成任务时使用。

<a id="verification"></a>
## 验证

vitest run packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts packages/media/image-generation/tests packages/media/tool-generate-image/tests packages/client/ui-image2/tests scripts/check-workspace-constraints.spec.ts：31 个文件、828 个测试通过，其中包括在 job-start 事件和历史行上记录 variants 3 与 eachImage 的逐图任务。

<a id="dev-note"></a>
## 开发备注

无。
