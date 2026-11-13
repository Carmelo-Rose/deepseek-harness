---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-13-logo-removal-card

English | [中文](2026-11-13-logo-removal-card.zh.md)

## Summary

Adds the required session event productPipeline/logo-removal for one batch logo-removal result.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-logo-removal-card
baseline: false
changes:
  - root: "event:productPipeline/logo-removal"
    previous: null
    after: "b6bb53444d27bd05a239715a86041dcbd62eed39fe72f935312472e6668f651e"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The session format version stays the same. A log that contains this event is refused by an older reader instead of dropping the card. Logs that do not contain it stay readable. The event is appended only after composer auto-submit and is not a model input.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/product-pipeline/tests/logo-removal.spec.ts packages/media/ui-product-pipeline/tests/logo-removal.client.spec.tsx: 2 files, 41 tests passed. pnpm exec tsc -b packages/media/product-pipeline packages/media/ui-product-pipeline packages/media/ui-product-compliance: exit 0.

<a id="dev-note"></a>
## Dev Note

None.
