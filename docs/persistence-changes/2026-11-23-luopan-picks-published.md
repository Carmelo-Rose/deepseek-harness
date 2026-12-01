---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-23-luopan-picks-published

English | [中文](2026-11-23-luopan-picks-published.zh.md)

## Summary

Adds the ordinary event type `luopan/picks-published`: one recommendation card published into the daily `luopan-picks-<date>` Session by the luopan-report host plugin. It carries the frozen `picks.db` batch's coordinates (batchId, pickId, category, source, date, importedAt, dataWindow) and its counts (total rows, rows per verdict, revision of that category's sheet today); the pick rows themselves stay in `picks.db`.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-luopan-picks-published
baseline: false
changes:
  - root: "event:luopan/picks-published"
    previous: null
    after: "f3cddd40555731052e72e9e217c538f8abc8a97c162bd41dc1b34e8c64055b4c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid: the change only appends a new ordinary event type and never touches an existing one, so old logs replay exactly as before. Older readers meeting the unknown type in a new log treat it through the standard known-types contract; the type carries no envelope or header change and no replay-time behavior beyond the `luopanPicks` projection and the picks Chat card that explicitly subscribe to it.

<a id="verification"></a>
## Verification

pnpm run gen-persistence-catalog regenerated known-event-types.ts and both catalogs with `luopan/picks-published` present; tsc -b packages/experimental/luopan-report passes; vitest packages/experimental/luopan-report (delivery, idempotent redelivery, card-data authorization) and packages/experimental/ui-luopan-report (card replay and rendering) pass. Full doc-sync and gate runs are owned by the maintainer.

<a id="dev-note"></a>
## Dev Note

None.
