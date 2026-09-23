---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-09-23-image2-reference-models

English | [中文](2026-09-23-image2-reference-models.zh.md)

## Summary

Adds optional reference-model checkpoints and request settings to Image2 job events.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing Image2 job events remain valid because both fields are optional. Replayers that know these fields can restore reference-model progress; older builds may ignore the ignorable event family. No Session format version change is required.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts packages/client/ui-image2/tests/composer.client.spec.tsx: 130 tests passed; pnpm run test:snapshot -t image2-reference-models: 1 snapshot passed.

<a id="dev-note"></a>
## Dev Note

None.
