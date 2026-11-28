---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-18-video-models

English | [中文](2026-11-18-video-models.zh.md)

## Summary

Adds required video/generation-v2 checkpoints for model-selected direct video jobs, explicit material roles and a distinct generated output attachment.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-18-video-models
baseline: false
changes:
  - root: "event:video/generation-v2"
    previous: null
    after: "4fe46604e4597e6dc2689a482c5ee332dd759cb9081e1d242eed38c868e0fc83"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Historical video/generation payloads remain unchanged and readable. New readers handle both event types. Older readers reject the unknown required video/generation-v2 event instead of interpreting a Wan request as H3; the event is not ignorable. Existing committed Session generations are not rewritten. The open-job projection cache version advances and can be rebuilt from the log.

<a id="verification"></a>
## Verification

Unverified: the user explicitly requested no checks or tests. Source tests cover model limits, material admission, terminal events and historical recovery; browser and persistence compatibility execution remain pending.

<a id="dev-note"></a>
## Dev Note

None.
