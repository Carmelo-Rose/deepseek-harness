---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-09-28-image2-task-id-checkpoint

English | [中文](2026-09-28-image2-task-id-checkpoint.zh.md)

## Summary

Persist accepted vendor task IDs in Image2 job checkpoints while an attempt is in flight.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-09-28-image2-task-id-checkpoint
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-09-23-image2-reference-models"
    after: "c471529a51c23bb37620eb24af718dfe5af8f966fd6039d293e9ecfc8c88bb3a"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-09-23-image2-reference-models"
    after: "831b83c322dcb01fe260137433c73cd7cfcedceb06ba464a8c399fa087629277"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-09-23-image2-reference-models"
    after: "76340a594317220a8963790d34a456d1d84cf895a4433a8722118fd432bb5ce7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The taskId properties are optional, so existing Image2 job events without them remain valid. Recovery readers use a checkpointed ID to poll an already accepted task after restart instead of submitting another generate request. The Session envelope and structural format are unchanged; no version bump is required.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/image-generation/tests/image-generation.spec.ts packages/media/image-generation/tests/slot-result.spec.ts packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/split-detect.spec.ts packages/media/image2-mode/tests/split.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts: 145 tests passed.

<a id="dev-note"></a>
## Dev Note

None.
