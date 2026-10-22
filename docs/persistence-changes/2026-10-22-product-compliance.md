---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-22-product-compliance

English | [中文](2026-10-22-product-compliance.zh.md)

## Summary

Adds product-inspection request and response audits and report-summary events, including the JSON-object response mode used by current inspection requests.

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
    after: "2d984f54be4c8ef06cb7da7dc05bfaeb77617ec4571120f8b1f0ff9b0cdebf0f"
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

Existing events and their meanings are unchanged. Each new event has a distinct discriminator; earlier readers that do not recognize these required event types refuse them rather than interpreting them as existing events. The writer remains V4. Within inspection input audits, responseFormat is optional on read so earlier records remain valid: absence means the mode was not recorded and never implies JSON-object mode. Current producers always persist the exact response mode before sending the request. Both SDKs retain current and earlier input records without synthesizing missing fields. Credentials and interactive login content remain excluded.

<a id="verification"></a>
## Verification

Focused detector, real Loader service and TypeScript SDK tests passed 32 cases. HTTP request assertions cover the audited JSON-object mode in both phases and located text observations; multiple JSON objects, null boxes, unknown observation kinds and ungrounded evidence remain rejected. The product-compliance-materials Session refresh and keyless replay passed. Python SDK projection passed two cases covering current audits and earlier audits without responseFormat.

<a id="dev-note"></a>
## Dev Note

None.
