---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-09-30-product-parameter-snapshots

English | [中文](2026-09-30-product-parameter-snapshots.zh.md)

## Summary

Records the optional user-confirmed product parameter snapshot in product-set job start and end events.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-09-30-product-parameter-snapshots
baseline: false
changes:
  - root: "event:productPipeline/job-end"
    previous: "2026-09-15-fork-media-events"
    after: "2a0016652b34c724aa1f0d5de9b4bd31a9a664508e787952bcf5d6e6d51a5e86"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-09-15-fork-media-events"
    after: "76f25ae643da9b812cee13c47ff9b8c8aaa0a856f3aee1c890c9e702e13b204d"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing V4 records remain valid because parameters is optional. Absence means no parameter snapshot was supplied; it never permits reading current history or inferring facts. No Session format version change is required.

<a id="verification"></a>
## Verification

Product pipeline admission test records a frozen parameter snapshot after caller mutation; product history tests cover persistence, deduplication and restoration, and the five-field form tests cover confirmation and save failures.

<a id="dev-note"></a>
## Dev Note

None.
