---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-15-image2-reference-subset

English | [中文](2026-10-15-image2-reference-subset.zh.md)

## Summary

Records the optional reference-model subset requested for an Image2 job.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-15-image2-reference-subset
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "855b7e9e297aecfc9ef3332feb562f8aa04e1b23b3870c3e998de41574f0c06c"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "425fe3bc88309cb0acf1536c500b9f6830b21116056d7ad6ebb2e5a93409e2a6"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-08-image2-nano-banana-2-1"
    after: "857d38a68c5c80eff2e499e8222991c3a5cbcfd0f057233ea4cb1ca265c00500"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Older events omit the subset and retain the existing all-applicable behavior. New readers preserve an explicit empty subset. Older readers ignore this optional request echo and continue to render the persisted result snapshot; regeneration uses the history row rather than the Session event.

<a id="verification"></a>
## Verification

Not run during development at the user's request. Focused replay and compatibility review remain pending.

<a id="dev-note"></a>
## Dev Note

None.
