---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-21-image2-each-image-slots

English | [中文](2026-11-21-image2-each-image-slots.zh.md)

## Summary

Image2 job events accept a slot count of 3, 5, or 7 and an optional eachImage flag, so an ordinary edit of several images runs as one job with one slot per source image.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The change only widens: every earlier event keeps a variants value of 1, 2, 4, 6, or 8 and omits eachImage, which a current reader treats as a shared-reference job. Image2 job events are ignorable Session events. An older reader that meets a variants value of 3, 5, or 7 uses it only as the slot total for the progress label and the single-tile layout, and reads the slots from the snapshot, so it shows the job correctly; it ignores the unknown eachImage field, which is used only by the Host when it retries or regenerates the job.

<a id="verification"></a>
## Verification

vitest run packages/media/image2-mode/tests/image2-mode.spec.ts packages/media/image2-mode/tests/entitlements.spec.ts packages/media/image-generation/tests packages/media/tool-generate-image/tests packages/client/ui-image2/tests scripts/check-workspace-constraints.spec.ts: 31 files, 828 tests passed, including the each-image job that records variants 3 and eachImage on its job-start event and history row.

<a id="dev-note"></a>
## Dev Note

None.
