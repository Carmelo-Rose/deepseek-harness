---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-25-compliance-card-highlights

English | [中文](2026-10-25-compliance-card-highlights.zh.md)

## Summary

Adds optional per-product problem highlights to the published product-compliance report card.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-25-compliance-card-highlights
baseline: false
changes:
  - root: "event:productCompliance/report-published"
    previous: "2026-10-22-product-compliance"
    after: "0d294bb9cffea558a9dcf687fcde500d500af14f375f433db71e1f47bc7de81d"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid. highlights is optional and absent from earlier publications; the card treats a missing list as no named problems and never infers a clean product from its absence.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/product-compliance/tests/service.spec.ts: 64 tests passed.

<a id="dev-note"></a>
## Dev Note

None.
