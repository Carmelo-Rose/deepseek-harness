---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-23-prompt-tool-features

English | [中文](2026-10-23-prompt-tool-features.zh.md)

## Summary

Records a prompt-local tool feature in user-source metadata and admits a user-source variant for same-process feature producers, following the LiveShare share-viewer principal acknowledgement on the same roots. The fork first recorded this transition on 2026-10-15; the official 0.2.1-rc.3 merge re-records it after the upstream record.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-23-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "dac14dbce10b0e76c205ff5641376f2a342e6a7022b96bc0066c3bc880bf23d1"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "7ec75571aa08c9133513c5bd582dc5d547cc99c777af8dff902b0d7982c4aac7"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "b3f5850552d9838a261996855241cb0762e721b243a6b67d8aa4704bca89c5fc"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "0915e24b09f6860566d489681c7a0d0c96d2ad20955f446459e2b17622d3f4ec"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing V4 records remain valid: an omitted toolFeature means ordinary input. New records retain the existing user kind and message content; the additive string selects live capabilities rather than changing message interpretation. Older readers can interpret the user input and logged request headers without consuming the feature field, or refuse unsupported metadata safely. No event discriminator, tool-call fields, or request-header representation changes. Current admission validates feature availability, the registry activates only the exact Agent when the message is claimed, and unknown selections fail at assembly. The existing log records every resulting tool-schema addition or removal. The change applies consistently to inbox messages, user messages, developer-message wrappers, and title-request message collections. Executable feature semantics require the current runtime; downgrade execution is not promised. The optional principal added by the predecessor record is orthogonal and keeps its owner-default semantics.

<a id="verification"></a>
## Verification

Core feature/scoped/PTC/tool tests passed 299 cases. API tests exercise durable source metadata, queue edits and steering, unavailable admission, and requestId retries. Real Web Loader regressions passed 8 selected cases for default, media-only, product-only, and combined composition. The media-tool-isolation recorded Session was produced through public Web prompt admission and the real loop, then replayed in two independent concurrent processes; its five turns have no media tools, only image_to_prompt, no media tools, only video_to_prompt, and no media tools, with four logged additions/removals and unchanged result metadata.

<a id="dev-note"></a>
## Dev Note

None.
