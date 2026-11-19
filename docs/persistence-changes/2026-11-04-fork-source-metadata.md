---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-04-fork-source-metadata

English | [中文](2026-11-04-fork-source-metadata.zh.md)

## Summary

Records prompt-local tool selection, original browser-folder membership, and the settled-child stop reason in message-source metadata, on top of the retry source.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-04-fork-source-metadata
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-retry-control-input"
    after: "39fd35e5657525f78921692fe79254ab36266704476c7726d7df749062b30596"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-retry-control-input"
    after: "8d6000b235ecae5120a646efdf5c35f881940977623a885f5729cbbac192f8bd"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-retry-control-input"
    after: "de211a14c663f197c31347c5ec461e25f6256f923ba29234ef9d1420ed79793d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-retry-control-input"
    after: "3a676608f5244256b424bb5b6070fdadf3e101c720cf8237e593f32ed9f309ce"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The integrated reader accepts records from the prior fork and upstream parents. Missing `toolFeature` retains ordinary prompt behavior, and absent, malformed, or mismatched folder origins retain the ordinary attachment presenter. Missing `stopReason` means the reason is unknown; writers always include it from the closed stop-reason union. The retry source carries none of these fields. Older V4 readers admit the unchanged producer-owned kinds and keep additional JSON source metadata. A runtime without prompt-local selection reads the message and recorded tool declarations without activating the live tool selection. Event discriminators, required fields, model-facing message bodies, and the Session format version are unchanged.

<a id="verification"></a>
## Verification

Focused Vitest checks passed for Session projections and upload admission in `session-controller`, and for the composer, attachment, and open-in-app clients on the integrated build. The host and client library builds passed. Linux snapshot lanes and the repository-wide test run were not executed for this record.

<a id="dev-note"></a>
## Dev Note

None.
