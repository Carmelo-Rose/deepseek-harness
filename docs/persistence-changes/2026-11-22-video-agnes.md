---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-22-video-agnes

English | [中文](2026-11-22-video-agnes.zh.md)

## Summary

Adds the 2k resolution to video/generation-v2 checkpoints so Agnes Video 2.5 jobs can record their output setting.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-22-video-agnes
baseline: false
changes:
  - root: "event:video/generation-v2"
    previous: "2026-11-18-video-models"
    after: "40f3eb6b06c4b96a185ccfdd09a4fdbdbc8ce0399799e503cde6b7f341f39e57"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The change only widens the resolution union. Every previously written video/generation-v2 payload still matches the new type, so new readers accept existing logs unchanged. A reader built before this change rejects only a checkpoint whose resolution is 2k, which can exist only after an Agnes job runs on a newer writer. Nothing is rewritten and the format version stays the same.

<a id="verification"></a>
## Verification

Source unit tests cover Agnes 2k admission and the 4–12 second bounds (packages/media/tool-generate-video/tests/tool.spec.ts). The persistence catalog was regenerated with gen-persistence-catalog. Replay against stored logs was not run.

<a id="dev-note"></a>
## Dev Note

None.
