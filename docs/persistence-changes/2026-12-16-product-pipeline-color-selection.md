---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-16-product-pipeline-color-selection

English | [中文](2026-12-16-product-pipeline-color-selection.zh.md)

## Summary

Adds optional colour-selection fields to product-pipeline job events: colors on productPipeline/job-start and its productPipeline/job-end extension, hasColors on productPipeline/job-settled, and structureHash, colorReference, and colorHash on productPipeline/cloud-input.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-product-pipeline-color-selection
baseline: false
changes:
  - root: "event:productPipeline/cloud-input"
    previous: "2026-10-14-cloud-product-main"
    after: "f9093706213e6c5016ab877697e339a9d03230583eb49924cba88dd0d3ccae1d"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: "2026-10-14-cloud-product-main"
    after: "74dff41ee8135e7bf1bf0e67003603d444dbe4341ef84e13208c450f5efa8084"
    decision: same-version
  - root: "event:productPipeline/job-settled"
    previous: "2026-11-01-sku-variants-partial-results"
    after: "d17b47fcb0ceaba5b0388d3dc0d5bee19ed20059f8b4255b1cac81dd703b87c7"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-10-14-cloud-product-main"
    after: "5f6e49e0cddf0e7ffc148f88c682a32fd2fd345fd2a622ee7e5439b2e6b716c6"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid because all added fields are optional and absent from historical events. Readers keep prior behaviour when they are absent: job-start and job-end treat missing colors as automatic colour handling; job-settled omits the result-card colour redo action when hasColors is absent; cloud-input keeps the previous single-reference identity based on sourceHash when structureHash, colorReference, and colorHash are absent. New records only add optional properties beside unchanged fields; older readers ignore unknown optional event properties and retain prior behaviour.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/media/product-pipeline/tests/cloud-main.spec.ts packages/media/product-pipeline/tests/product-jobs.spec.ts packages/media/product-pipeline/tests/product-pipeline-remote.spec.ts packages/media/product-pipeline/tests/colors.spec.ts packages/media/product-pipeline/tests/product-pipeline.spec.ts packages/media/product-pipeline/tests/product-job-migration.spec.ts: 102 tests passed. pnpm --silent run verify-persistence-changes: ok.

<a id="dev-note"></a>
## Dev Note

None.
