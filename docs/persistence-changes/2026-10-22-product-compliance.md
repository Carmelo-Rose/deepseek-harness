---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-22-product-compliance

English | [中文](2026-10-22-product-compliance.zh.md)

## Summary

Adds product-inspection request and response audit events and report-summary events, including the JSON-object response format, the optional thinking-disable flag on audit inputs, and the optional issue, confirm, failed-product, and reason fields on the report summary.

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
    after: "6f2a78ced66c714442f869991a8e3976557a3f3c1fdcf86c0c11be91b1978ecf"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid. Within inspection input audits, responseFormat and disableThinking are optional on read: absence means the value was not recorded and never implies JSON-object mode or enabled thinking. Current producers persist the exact response mode and the thinking decision before sending the request. On report summaries, the new counts and reason are optional: absence means the value was not recorded and never implies a clean result or a completed batch. Earlier readers ignore fields they do not know. No event discriminator or writer version changes. Credentials and interactive login content remain excluded.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/product-compliance/tests: 280 passed, 1 skipped. pnpm exec vitest run packages/media/ui-product-compliance/tests: 113 passed. pnpm run build:check: host and client aggregates passed. Detector assertions confirm the field is absent by default and that the enabled request body matches its persisted input audit. TypeScript SDK product-compliance projection: 2 passed. Python SDK product-compliance projection: 2 passed. pnpm run verify-persistence-changes and pnpm run verify-config-catalog passed after recording.

<a id="dev-note"></a>
## Dev Note

None.
