---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-22-product-compliance

English | [中文](2026-10-22-product-compliance.zh.md)

## Summary

Adds product-inspection request and response audits and report-summary events.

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
    after: "3664c9c985af5321655cdfbb7fc7e1bb0a6eceb3c844f2dab187f5e3c5f9b34e"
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

Existing events and their meanings are unchanged. Each addition has a distinct event discriminator. Current readers retain the new events and both SDKs project them. Earlier readers that do not recognize these required event types refuse them instead of interpreting them as an existing event. The writer remains V4. Audit inputs contain immutable material references and exact model request fields, with credentials and interactive login content excluded.

<a id="verification"></a>
## Verification

The real Loader service tests passed seven cases covering owned evidence, model I/O, report queries, cancellation, continuation and disposal. The recorded product-compliance-materials Session replays without a key. TypeScript and Python SDK projection tests passed for all three new event types. Browser tests verify that login pages and their inputs do not become inspection materials.

<a id="dev-note"></a>
## Dev Note

None.
