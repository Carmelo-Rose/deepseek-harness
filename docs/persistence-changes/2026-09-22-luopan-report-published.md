---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-09-22-luopan-report-published

English | [中文](2026-09-22-luopan-report-published.zh.md)

## Summary

Adds the ordinary event type `luopan/report-published`: one luopan report card published into a daily report Session by the host-side delivery plugin, carrying the frozen collector batch's coordinates (batchId, reportId, lane, date, executedAt, runIds) and summary statistics (event counts, category coverage, first-level category breakdown, backlog flag, scope prefixes).

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-09-22-luopan-report-published
baseline: false
changes:
  - root: "event:luopan/report-published"
    previous: null
    after: "dc8128b0e258b5ac2d49da6c2281f6e1c8009b795866ec9a903782a3e9cc9bed"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid: the change only appends a new ordinary event type and never touches an existing one, so old logs replay exactly as before. Older readers meeting the unknown type in a new log treat it through the standard known-types contract; the type carries no envelope or header change and no replay-time behavior beyond projections that explicitly subscribe to it.

<a id="verification"></a>
## Verification

pnpm run gen-persistence-catalog regenerated known-event-types.ts and both catalogs with `luopan/report-published` present; tsc -b packages/experimental/luopan-report passes (the declaring package compiles against the merged SessionEventMap). Full doc-sync and gate runs are owned by the maintainer.

<a id="dev-note"></a>
## Dev Note

None.
