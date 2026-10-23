---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-22-product-compliance

English | [中文](2026-10-22-product-compliance.zh.md)

## Summary

Adds an optional provider-thinking setting to the product-inspection request audit while retaining the exact request option when enabled.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-22-product-compliance
baseline: false
changes:
  - root: "event:productCompliance/model-input"
    previous: null
    after: "821f817bbd140ea398314daaf0292b219085e9ea7ad89d0f5dc0ff428f633622"
    decision: same-version
  - root: "event:productCompliance/model-output"
    previous: null
    after: "ba91f60a824033c63907e2bccb6390cc89e59ee404e1ac1840700cb66b641f7b"
    decision: same-version
  - root: "event:productCompliance/report-published"
    previous: null
    after: "484e290e8f2a62c04ad8f8ad5067991497417267f6e1335293560e3f211e348b"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing model-input events remain valid because thinking is optional. New readers treat its absence as the provider default and never infer that thinking was disabled. When present, the field records an audit-only request option; it does not cause a stored request to be replayed. Readers of the earlier product-compliance event declaration can ignore this optional JSON property without changing event meaning, while readers predating the event discriminator already refuse the event as unsupported.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/product-compliance/tests/config.spec.ts packages/media/product-compliance/tests/detector.spec.ts packages/media/product-compliance/tests/taobao-policy.spec.ts packages/media/product-compliance/tests/taobao.lifecycle.spec.ts: 91 tests passed. Detector assertions confirm the field is absent by default and that the enabled request body matches its persisted input audit.

<a id="dev-note"></a>
## Dev Note

None.
