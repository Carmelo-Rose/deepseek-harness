---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-08-image2-nano-banana-2-1

English | [中文](2026-10-08-image2-nano-banana-2-1.zh.md)

## Summary

Adds optional modelV3 and referenceModelsV3 so Image2 can record Nano Banana 2.1.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-08-image2-nano-banana-2-1
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-01-image2-reference-swap"
    after: "3dfdd63d27927b3534571e0de5a9f7f16a7ae8837b8c8ee15b7088254917405d"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-01-image2-reference-swap"
    after: "48fd33ef61b31dbd6624af917ab5bcc89bc2ba10da84c789e6dd71d6c339510a"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-01-image2-reference-swap"
    after: "65fa99d486a4bd44f0129ce8a80ff4849938346e5d5c8a07296d7a22700a6767"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Image2 job events stay valid. GPT Image 2 still uses modelV2. GPT Image 2.5 and Sunburst still use model. A Nano Banana 2.1 selection uses modelV3. Reference lists that include nano-banana-2.1 use referenceModelsV3. Lists that include gpt-image-2.5 and not nano-banana-2.1 still use referenceModelsV2. Other lists still use referenceModels. Current readers normalize the newest present field. Older readers ignore the optional fields and still render primary results. The events stay ignorable, and SESSION_FORMAT_VERSION stays V4. The image2_history domain stays version 3 and accepts the new id beside the previous ids.

<a id="verification"></a>
## Verification

The checkout check hook blocked local vitest, so the focused Image2 suites were not executed here. The later /dsh-check gate owns verify-persistence-changes, verify-entitlement-catalog, and verify-client-ui-i18n.

<a id="dev-note"></a>
## Dev Note

None.
