---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-13-fork-source-metadata

English | [中文](2026-11-13-fork-source-metadata.zh.md)

## Summary

Records prompt-local tool selection, original browser-folder membership, and the settled-child stop reason in message-source metadata, on top of the retry source and the Timeline priority notice.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-fork-source-metadata
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-05-timeline-priority-notice"
    after: "a60f26ba23c6898d5e9e29822aab4d3facdb27ae754adb481ad1aaa73e56f1b5"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-05-timeline-priority-notice"
    after: "51afd6c7a1f5342d8316f2ff871bc46ae312e7ced8e37c129dd5be9c222e993a"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-05-timeline-priority-notice"
    after: "b59ad9e2f0772c1f2978b3503abc00b8fa020f8c28268c45f23d0162da22709f"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-05-timeline-priority-notice"
    after: "41f970def5a8f2ef1d7b5f72a029065017c4b2363f960c38148e267eea5a800e"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The integrated reader accepts records from the prior fork and upstream parents. Missing `toolFeature` retains ordinary prompt behavior, and absent, malformed, or mismatched folder origins retain the ordinary attachment presenter. Missing `stopReason` means the reason is unknown; writers always include it from the closed stop-reason union. The retry source carries none of these fields. Older V4 readers admit the unchanged producer-owned kinds and keep additional JSON source metadata. A runtime without prompt-local selection reads the message and recorded tool declarations without activating the live tool selection. Event discriminators, required fields, model-facing message bodies, and the Session format version are unchanged.

<a id="verification"></a>
## Verification

Re-recorded after the upstream Timeline priority notice record on the same roots. The host and client library builds and the host test typecheck passed on the integrated tree. Linux snapshot lanes and the repository-wide test run were not executed for this record.

<a id="dev-note"></a>
## Dev Note

None.
