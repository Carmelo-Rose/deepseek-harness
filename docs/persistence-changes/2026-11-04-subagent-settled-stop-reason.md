---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-04-subagent-settled-stop-reason

English | [中文](2026-11-04-subagent-settled-stop-reason.zh.md)

## Summary

Adds an optional stopReason to the subagent-settled message source so a settled-child notice records the exact terminal reason.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-04-subagent-settled-stop-reason
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "24a1c65d9ac138dd28633c1bd138a13bc43fe7c63c0dd3c59ffe477a25701030"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "0b6b9bbe8fc2494c2f48a50bd2e3f7ddfb4b86861775c7d9b33835fba143b3e7"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "62659318354a4993463e89908f00b51b1744840adc13a72784bfe3996d915e6e"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-02-product-compliance-folder-origins"
    after: "52c11917fd6c13bb6eab7c8a6876114bcfa7c5f1bcbc03f35ad60148902fba28"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Older records and readers remain valid: the field is optional, historical notices omit it, and readers treat absence as unknown rather than as a specific stop reason. Writers always include it, and its value is the closed stop-reason union, so an absent field cannot be misread as another reason. No Session format version change is needed.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/subagent/subagent/tests/continuation-messages.spec.ts: 14 tests passed.

<a id="dev-note"></a>
## Dev Note

None.
