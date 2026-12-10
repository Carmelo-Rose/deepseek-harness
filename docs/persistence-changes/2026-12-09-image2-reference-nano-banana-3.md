---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-09-image2-reference-nano-banana-3

English | [中文](2026-12-09-image2-reference-nano-banana-3.zh.md)

## Summary

Records Nano Banana 3 comparison outputs and explicitly selected Nano Banana 3 reference models in Image2 Session events.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-reference-nano-banana-3
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "f2cc226ade6a99646f8cf36ba09a829b2080963ec5ecaa302bd61d05a3a6ed00"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "82a0f26817551bbc4288394ecc3799562345cab9b434741deda5baa5c1dab68e"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "3fd1f6a7c4d38de73761b25e154d24aa3f6295496b382877564fd180d2b4b707"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing events keep their original model literals and reference fields. Current readers prefer the new optional full request and result fields. Earlier readers see only the legacy subset of known reference models and results. An explicit request containing only Nano Banana 3 projects an empty list, so an earlier reader cannot mistake it for a request to run all available comparisons. An earlier reader can still render the primary job and known comparisons.

<a id="verification"></a>
## Verification

The codec and reference-generation regression assertions were updated. Local tests and service-machine verification were not executed.

<a id="dev-note"></a>
## Dev Note

None.
