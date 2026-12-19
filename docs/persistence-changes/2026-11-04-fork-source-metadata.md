---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-04-fork-source-metadata

English | [中文](2026-11-04-fork-source-metadata.zh.md)

## Summary

Records prompt-local tool selection, original browser-folder membership, and the settled-child stop reason in message-source metadata after the integrated Timeline notice transition.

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
    previous: "2026-11-25-latest-reminder-source"
    after: "5795ec2fec2c03b612e55a68384ecfb7200645e19c2b39e4ac92b13d243cf352"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "4404ffd7b4a80f25222214b89c975c929aef75bc4d86d4eec17c3cdefea2ed2f"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "95c03de6202712e85463cea47c679e2c8fce0c93701b27e54816cd9feacb1992"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "57bced5131711fa1b0fa77fa43a087002a71a0c21f3e2421d755a2e2afaf6a6b"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The integrated reader accepts records from earlier fork and upstream writers. Missing toolFeature retains ordinary prompt behavior, and absent, malformed, or mismatched folder origins retain the ordinary attachment presenter. Missing stopReason means the reason is unknown; writers always include it from the closed stop-reason union. The retry source carries none of these fields. Older V4 readers admit the unchanged producer-owned kinds and keep additional JSON source metadata. A runtime without prompt-local selection reads the message and recorded tool declarations without activating the live tool selection. Event discriminators, required fields, model-facing message bodies, and the Session format version are unchanged.

<a id="verification"></a>
## Verification

Persistence schema history verification and catalog regeneration confirm the integrated root schemas. Focused Vitest checks for message-source projections and upload admission cover the merged source metadata.

<a id="dev-note"></a>
## Dev Note

None.
