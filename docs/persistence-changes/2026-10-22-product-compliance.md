---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-22-product-compliance

English | [中文](2026-10-22-product-compliance.zh.md)

## Summary

Adds product-inspection request and response audit events and report-summary events, including the JSON-object response format, the optional thinking-disable flag on audit inputs, optional batch counts and reasons, and optional per-product names, lifecycle states, issue counts, confirmation counts, unchecked minimums, retry eligibility and failure reasons.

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
    after: "fdd5284a9862d8739149a05c9da161984c5f2e0eb3047fbac0706b3aff9408b6"
    decision: same-version
  - root: "event:productCompliance/model-output"
    previous: null
    after: "ba91f60a824033c63907e2bccb6390cc89e59ee404e1ac1840700cb66b641f7b"
    decision: same-version
  - root: "event:productCompliance/report-published"
    previous: null
    after: "c3a095ab827f8193502d89a77eb98083600972020f534705ea01832de7ff0bbd"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid. Within inspection input audits, responseFormat and disableThinking are optional on read: absence means the value was not recorded and never implies JSON-object mode or enabled thinking. Current producers persist the exact response mode and the thinking decision before sending the request. Report counts, reasons and items are optional: absence means the value was not recorded and never implies a clean result or a completed batch. Per-product items preserve the original product identity; empty internal-record placeholders do not count as confirmations. Per-product unchecked and retryable are optional: absence means the value was not recorded, so readers show coverage as unknown or incomplete and render no targeted-continuation action rather than assuming a clean or non-retryable result. Earlier readers ignore fields they do not know; current readers display only the batch summary for publications without items. No event discriminator or writer version changes. Credentials and interactive login content remain excluded.

<a id="verification"></a>
## Verification

node_modules/.bin/vitest run packages/media/product-compliance/tests packages/media/tool-product-compliance/tests packages/media/ui-product-compliance/tests: 473 passed, 1 skipped. pnpm run verify-persistence-changes reports the current roots match the recorded history.

<a id="dev-note"></a>
## Dev Note

None.
