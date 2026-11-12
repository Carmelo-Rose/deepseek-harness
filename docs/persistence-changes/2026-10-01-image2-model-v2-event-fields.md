---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-01-image2-model-v2-event-fields

English | [中文](2026-10-01-image2-model-v2-event-fields.zh.md)

## Summary

Adds an optional extended model field to Image2 job events for GPT Image 2 selections.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-01-image2-model-v2-event-fields
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "c62cfe660c92625a934198eecea556530f55cdd0cfcfe67d03dcd3123537f6f4"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "3c6d29d8a629e774f062a899f0690ec5e7efed56ef3acddf5ac0ddfb6d79ff68"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-09-28-image2-task-id-checkpoint"
    after: "e01785235885d9990681199fb1a9638d92ca0aed0b8913d9cee9f840269680e5"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The original model fields keep their accepted values. GPT Image 2 is written to optional modelV2 fields on the job and slot checkpoints; readers that do not know these fields can still read the job events and render their image results, though they do not show the new model label. Events remain ignorable and the Session format version is unchanged.

<a id="verification"></a>
## Verification

pnpm run gen-entitlement-catalog, pnpm run gen-persistence-catalog, and pnpm run verify-persistence-formats --write completed. The focused Image2 client and mode tests passed.

<a id="dev-note"></a>
## Dev Note

None.
