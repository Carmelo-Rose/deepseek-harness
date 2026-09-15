---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# Image2 and product-pipeline job events

English | [中文](2026-09-15-fork-media-events.zh.md)

## Summary

Records the fork's Image2 and product-pipeline job events as new persistence roots: `image2/job-start`, `image2/job-progress`, `image2/job-end`, `image2/split`, `productPipeline/job-start`, and `productPipeline/job-end`. Each carries the stable job identity plus the run snapshot the browser renders as a task card and as workspace history; no existing root changes.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-09-15-fork-media-events
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: null
    after: "7a6ea33ca46dd368588c3ff86a1c53545156041046c0f452df6f8d6344a18147"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: null
    after: "35054327c94e07c75ae14d3e4ef849b47c7a5aacc5d736092f4af5a3357e1367"
    decision: same-version
  - root: "event:image2/job-start"
    previous: null
    after: "f0a055b2aa15092d9f5d84fbf691af5774af914007408a942e2fc7321b2e6557"
    decision: same-version
  - root: "event:image2/split"
    previous: null
    after: "6f502dcd99bbb0b2fcd41cece5ff250e5dd2e1525ef0a1656f08a8971f9570e1"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: null
    after: "8326830f28a9becd260d280f70c013b838344141e008df73dd44eff450457f7e"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: null
    after: "4f10491fa2baa4840767234a0fd24a9b519dcb1292758c083428a1aecd15d55c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Every transition is a root addition with no predecessor, so no existing schema is narrowed or reshaped and the Session writer version is unchanged. A log written before these plugins existed reads exactly as it did. The six types are declared in this repository, so they stay inside the build's known event vocabulary (`packages/core/session/src/known-event-types.ts`) and a composition that does not mount the media plugins still reconstructs a log that contains them.

<a id="verification"></a>
## Verification

Ran `pnpm exec tsx scripts/gen-persistence-catalog.ts` to regenerate the inventory from current source, `pnpm exec tsx scripts/persistence-changes.ts --record 2026-09-15-fork-media-events --decision same-version` to author this record and its schema snapshot, and `pnpm run verify-persistence-changes` to confirm the tree and history agree.

<a id="dev-note"></a>
## Dev Note

None.
