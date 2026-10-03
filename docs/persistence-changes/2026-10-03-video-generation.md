---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-03-video-generation

English | [中文](2026-10-03-video-generation.zh.md)

## Summary

Adds complete checkpoints for direct video generation to the Session log.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-03-video-generation
baseline: false
changes:
  - root: "event:video/generation"
    previous: null
    after: "c7ae247e249016049b46fe889e21079d9e8f11fedf0cd2e177153bb1335d504b"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Session events remain unchanged. The new video/generation event is required on read: harnesses that do not recognize it refuse these histories. The V4 envelope is unchanged, so this event addition does not require a writer-version increase. Durable attachment references authorize video downloads; expiring vendor URLs are not persisted.

<a id="verification"></a>
## Verification

Focused direct-video tests cover success, provider failure, cancellation, disposal settlement, and abandoned-job recovery. The shipped Web composition replays a video-only Session, generates directly without a model Turn, and retains downloads after refresh. TypeScript and Python SDK tests preserve the same checkpoint payloads.

<a id="dev-note"></a>
## Dev Note

None.
