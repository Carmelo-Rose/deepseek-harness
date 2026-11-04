---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-03-product-compliance-temperature

English | [中文](2026-11-03-product-compliance-temperature.zh.md)

## Summary

Records the optional sampling temperature in the product-compliance model-input audit event.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-product-compliance-temperature
baseline: false
changes:
  - root: "event:productCompliance/model-input"
    previous: "2026-10-22-product-compliance"
    after: "a5e429ec56dcd335adf5b68c901e8f62810533dec5fcb69d30478da2641aa4fb"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid: the field is optional, and its absence means the request used the provider's default temperature. The Host never reads this audit event back to drive inspection; it is retained for audit and projected by the SDKs without interpreting model settings, so older readers treat the extra optional member as unused audit data.

<a id="verification"></a>
## Verification

Covered by packages/media/product-compliance/tests/detector.spec.ts, case 'sends and records the configured sampling temperature only when one is set'; not executed when this record was written.

<a id="dev-note"></a>
## Dev Note

None.
