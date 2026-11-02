---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-01-sku-variants-partial-results

English | [中文](2026-11-01-sku-variants-partial-results.zh.md)

## Summary

Records replayable SKU classification inputs and optional per-image main-generation outcomes.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-01-sku-variants-partial-results
baseline: false
changes:
  - root: "event:productPipeline/job-settled"
    previous: "2026-10-14-cloud-product-main"
    after: "ef0dbed420a55f0c426ad1e10f21c75d06ad59ac173146b32301253c17fdcfb4"
    decision: same-version
  - root: "event:productPipeline/sku-input"
    previous: null
    after: "e12ae8fee25c5495dba0c96926bf95d1aa38f779f3ba4c554ba9e8dd11604816"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing job-settled events remain valid because main is optional; readers never infer attempt counts or retry permission when it is absent. New sku-input events have a distinct discriminator. Current readers validate their attachment references, while older readers can reject an unrecognized required event without interpreting it as another event. No committed Session generation is replaced. Existing product job fields retain their meanings; newly frozen SKU budgets and attempt counts are optional.

<a id="verification"></a>
## Verification

SKU classifier tests: 18 passed. SKU publication and recovery integration tests: 5 passed, including missing-source refusal and retained published files. Backend and tool tests: 62 passed. Client package tests: 84 passed, including historical outcomes without main metadata and retry requests limited to explicitly safe failed sources.

<a id="dev-note"></a>
## Dev Note

None.
