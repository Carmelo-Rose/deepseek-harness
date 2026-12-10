---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-09-image2-nano-banana-3

English | [中文](2026-12-09-image2-nano-banana-3.zh.md)

## Summary

Records Nano Banana 3 selections on the job and any retried slot that uses it.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-nano-banana-3
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-21-image2-each-image-slots"
    after: "a247cb035db35161a03fa2ed995f0690e7c6f53321205b4b2de3196f72370092"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-21-image2-each-image-slots"
    after: "4acc8324bd41eaffb8047f1b620d658978adc865fed190c4ffad0b84c7e4d160"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-21-image2-each-image-slots"
    after: "3eb6bb5b4e0ced254b62ee882a04e1ca9417bc9506ef206ba528b6d6f3a08f9a"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Image2 writes the optional modelV6 field for Nano Banana 3 selections at 1K, 2K, and 4K. Current readers accept earlier model fields and recover the new selection from modelV6. Older readers omit the model selection for these jobs or slot overrides and can still display their prompts and results. The Session format version stays at 4. The Image2 history and saved-template schemas accept the new selection at their existing versions.

<a id="verification"></a>
## Verification

The Image2 job and retry-slot tests and the joint-reference Session fixture cover the new selection. This checkout did not run the tests or submit a live vendor request.

<a id="dev-note"></a>
## Dev Note

None.
