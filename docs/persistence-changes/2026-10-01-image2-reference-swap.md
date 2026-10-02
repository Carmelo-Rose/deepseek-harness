---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-01-image2-reference-swap

English | [中文](2026-10-01-image2-reference-swap.zh.md)

## Summary

Adds the optional referenceModelsV2 checkpoint for Image2 runs comparing a GPT Image 2 primary with GPT Image 2.5.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-01-image2-reference-swap
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "03d4e2c3d1987553ef7ede89e929a8afa3aa51d435e0f2c4e4295a9074e6670c"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "5a1d751ef0d65a6a193ecc5fc898c0362c895a3d7a6d13c771757e2f1543a4f0"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-01-image2-model-v2-event-fields"
    after: "0aeabddf664214baea1c52256ac200d7908553c5b2de34df98ea015c3d6bf750"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing referenceModels values and model literals remain unchanged. Runs containing a GPT Image 2.5 reference use only referenceModelsV2; current readers normalize both fields for presentation and restart recovery. Older readers ignore the optional extension and still render primary results. Other primary models continue writing the original referenceModels field. The ignorable Image2 events do not enter model context, and the Session writer remains V4.

<a id="verification"></a>
## Verification

Focused Image2 generation, history regeneration, entitlement, and client composer tests pass (137 tests). The image2-reference-models keyless snapshot covers both primary selections and their reference checkpoints; focused Host/Client TypeScript builds pass.

<a id="dev-note"></a>
## Dev Note

None.
