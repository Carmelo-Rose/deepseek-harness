---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-06-image2-gpt-image-2-6-reference

English | [中文](2026-11-06-image2-gpt-image-2-6-reference.zh.md)

## Summary

Records GPT Image 2.6 reference results on optional referenceModelsV4 and accepts that id on the optional job request referenceModels list.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-image2-gpt-image-2-6-reference
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "d5b0c3b4dcce820fe86d3a26b4494cfdadecde0dd9069bba6846da46bfa18328"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "3554869c109f87f3e2cf8db066f8c1d584869cfdaf498276f765f8c8ae092ca4"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-11-06-image2-gpt-image-2-6"
    after: "f394021c2fea91e746d1a441cac25b7ebbcab61afb86da0576a03ca840730bcd"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Image2 job events stay valid. A reference list that includes gpt-image-2.6 is stored on the optional snapshot field referenceModelsV4. A list that includes nano-banana-2.1 and omits gpt-image-2.6 stays on referenceModelsV3. A list that includes gpt-image-2.5 and omits both of those ids stays on referenceModelsV2. Every other list stays on referenceModels. Current readers take referenceModelsV4 when it is present, then referenceModelsV3, then referenceModelsV2, then referenceModels. Older readers leave referenceModelsV4 unread and still render the primary slots from the unchanged model fields. The optional request echo referenceModels can include gpt-image-2.6; older events omit that id, and a current reader accepts both. Rendering the primary result does not require recognizing every request-echo id. The events stay ignorable. SESSION_FORMAT_VERSION stays unchanged. The image2_history domain stays version 3 and accepts gpt-image-2.6 on its reference-model list; older rows stay legal.

<a id="verification"></a>
## Verification

vitest run of image2-mode.spec.ts, entitlements.spec.ts, image2-shutdown.spec.ts, composer.client.spec.tsx, entitlements.client.spec.ts, subjects.client.spec.ts, and gen-entitlement-catalog.spec.ts passed (288 tests). gen-entitlement-catalog --check reported the catalog up to date. verify-translation-pairing reported the image2-mode and ui-image2 README pairs consistent. pnpm run build:artifacts and pnpm run build:check passed. Browser, assembled web snapshot, and live vendor e2e were not run.

<a id="dev-note"></a>
## Dev Note

None.
