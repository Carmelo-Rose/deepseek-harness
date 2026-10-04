---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-04-hat-reference-preview

English | [中文](2026-10-04-hat-reference-preview.zh.md)

## Summary

Hat-reference previews add optional remake metadata to video/generation checkpoints, including progress, source start, grounded analysis, reference-edit prompt, original-audio status and pending lip-sync review.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-04-hat-reference-preview
baseline: false
changes:
  - root: "event:video/generation"
    previous: "2026-10-03-video-generation"
    after: "c682affd5b031fafd2ff9526109a32edc9d2cd3e12b7f9d58bb41ea2124e9998"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The existing event name and required fields are unchanged. Older checkpoints omit remake and retain ordinary video behavior. New readers accept both forms; the optional addition requires no structural Session writer bump. Open-job recovery retains optional template metadata and does not resubmit paid work.

<a id="verification"></a>
## Verification

Focused direct-video and analysis tests pass, the package compiles, and the authored hat-reference-remake Session replays through dsh --profile headless. Template input and output-file selection have focused client tests; local media and Web composition checks cover the workflow separately.

<a id="dev-note"></a>
## Dev Note

None.
