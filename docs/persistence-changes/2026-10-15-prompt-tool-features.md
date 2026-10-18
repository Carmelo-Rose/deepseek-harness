---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-15-prompt-tool-features

English | [中文](2026-10-15-prompt-tool-features.zh.md)

## Summary

Records a prompt-local tool feature in user-source metadata and admits a user-source variant for same-process feature producers, following the user-rpc principal acknowledgement on the same roots.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-15-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-user-rpc-principal"
    after: "cc4289833d78d9d73b254b39d46f2564211510b800050de7034563e47ca2219b"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-user-rpc-principal"
    after: "ea5d46b20a7c4089249c8e6f094798fee4da0c83242fe600f19e5ac7fc3cdf15"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-user-rpc-principal"
    after: "b608e3d58bf9ea0ff02f43e752147de39123a56f1eab85981f78ea7d736b3ec5"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-user-rpc-principal"
    after: "1cb49936a34e3b36582f4656609bf02782f58a5850de8efc961ba9eda02ff3ae"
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
