---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-23-prompt-tool-features

English | [中文](2026-10-23-prompt-tool-features.zh.md)

## Summary

Records prompt-local tool selection in user-source metadata on top of the V4 subagent settlement attribution transition.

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
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "102a3b565b43b77ec2b626a7a065d74b3560bb4e0e943a067852f14acf31f990"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "52acca8937bbc7ed475645c722110143887fa0d148d3cccca8c7c5ee83c9ced0"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "12ee9b17ffaad58c45155ba9fc6eef5b31eaab2194a35048cce515585f2b0448"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-subagent-settlement-attribution"
    after: "f5140e43eebcb9e4cc013060919d7bb30cd05678e1bb2914cbdcbd87c5496779"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The integrated reader accepts records from both parents. Missing `toolFeature` retains ordinary prompt behavior. Missing `stopReason` retains the generic settlement title without inferring an outcome from the notice text. The two fields belong to separate source kinds. Older V4 readers admit the unchanged producer-owned kinds and retain additional JSON source metadata. A runtime without prompt-local selection continues to read the message and recorded tool declarations without activating the live tool selection. A reader without the settlement outcome display keeps the notice content. Event discriminators, model-facing message bodies, and the Session format version are unchanged.

<a id="verification"></a>
## Verification

Focused Vitest checks passed 60 tests for prompt feature selection, request admission and retries, settlement notices, and the provider adapter. Another 34 passed for native V4 source admission and attribution preservation. The integrated build passed 46 shipped Web browser checks and three built offline child scenarios. Session projection checks also passed.

<a id="dev-note"></a>
## Dev Note

None.
