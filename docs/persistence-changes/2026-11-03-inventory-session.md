---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-03-inventory-session

English | [中文](2026-11-03-inventory-session.zh.md)

## Summary

Adds a Session event for browser-local inventory reconciliation submissions and results.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-inventory-session
baseline: false
changes:
  - root: "event:inventory/reconciliation"
    previous: null
    after: "11c33dd3562ae97021f7370cf14e1828c7351139e8efbb98dde1a47234954529"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Sessions remain readable. A reader that does not recognize the required new event refuses the newer Session instead of dropping its record. Workbook bytes remain browser-local.

<a id="verification"></a>
## Verification

On the 3080 host, two Web end-to-end tests passed, including Session replay, and nine Session-list tests passed. Live browser acceptance verified the workbook download and zero file uploads.

<a id="dev-note"></a>
## Dev Note

None.
