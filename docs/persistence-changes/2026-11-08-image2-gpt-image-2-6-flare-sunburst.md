---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-08-image2-gpt-image-2-6-flare-sunburst

English | [中文](2026-11-08-image2-gpt-image-2-6-flare-sunburst.zh.md)

## Summary

Records GPT Image 2.6 Flare and GPT Image 2.6 Sunburst job selections on optional modelV5, on the job event and on retried slots.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-08-image2-gpt-image-2-6-flare-sunburst
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "fba457e7526bee0d7534b4ec57361a3688d4a79851d5f5f7057623a6eb38228b"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "b8f4bbc092686afb7717ece61d1eb8f1194b722a07f3ccb2e2abb1248164f109"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-06-image2-gpt-image-2-6-reference"
    after: "f78bcbb99e2a9ba94bd40f7419c065fccfa9a257292355ae2169668b92d8f1a3"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Image2 job events stay valid. A selection of gpt-image-2.6-flare or gpt-image-2.6-sunburst is stored on the optional field modelV5 of the job event data and of a slot that overrode the job model. The model, modelV2, modelV3 and modelV4 fields keep their original literal sets. Current readers take modelV5 when it is present, then modelV4, modelV3, modelV2 and model. Older readers leave modelV5 unread, so a job on one of the two new models shows no model label there but keeps its prompt, aspect ratio, variants and slot results. The events stay ignorable. SESSION_FORMAT_VERSION stays unchanged. The image2_history domain stays version 3 and widens its model row in place; rolling back to an older build moves rows that name the new models aside through backup-and-skip, as it did for earlier models.

<a id="verification"></a>
## Verification

vitest run of image-generation.spec.ts, image2-mode.spec.ts, entitlements.spec.ts, composer.client.spec.tsx, entitlements.client.spec.ts, subjects.client.spec.ts and gen-entitlement-catalog.spec.ts passed. gen-entitlement-catalog regenerated the catalog with the two new image2.model values. Browser, assembled web snapshot and live vendor e2e were not run.

<a id="dev-note"></a>
## Dev Note

None.
