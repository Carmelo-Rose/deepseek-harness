---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-02-product-compliance-folder-origins

English | [中文](2026-11-02-product-compliance-folder-origins.zh.md)

## Summary

Records original browser-folder membership on direct inspection user-message sources.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-02-product-compliance-folder-origins
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-23-prompt-tool-features"
    after: "6b4e174849cac433590ede6fe0b913411ce03c966a19a4f4e609f9a459cdeb1a"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-23-prompt-tool-features"
    after: "bfaca82e766b61d33c85cfe6e943d5d7a73b7c36a16401fcd64fc35702af23f2"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-23-prompt-tool-features"
    after: "0ea5d2fd31eeb7ed30e679a2272eb2450be047a2000a52139dbec26c01f5aac8"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-23-prompt-tool-features"
    after: "a98e786fc9950e34bdadf55665734e4feb551264be807ba14a280e56310d9ba2"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The added source alternative retains kind=user and toolFeature=product-compliance. Existing readers accept the established user source and unchanged model content while ignoring folder origins. New readers retain the ordinary attachment presenter for absent, malformed, or mismatched origins. No existing event discriminant or required field changes; all source-bearing roots remain readable in the same Session format.

<a id="verification"></a>
## Verification

Host schema and service tests pass, including original byte counts, duplicate content-addressed image occurrences, no ordinary model turn, and persistence reopen. Chat source/attachment presenter tests and UI folder-source parsing tests pass.

<a id="dev-note"></a>
## Dev Note

None.
