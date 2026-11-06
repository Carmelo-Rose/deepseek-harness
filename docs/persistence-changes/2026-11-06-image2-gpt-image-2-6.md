---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-06-image2-gpt-image-2-6

English | [中文](2026-11-06-image2-gpt-image-2-6.zh.md)

## Summary

Adds optional modelV4 so Image2 job events can record GPT Image 2.6, and widens the shared HD size union with 1K.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-image2-gpt-image-2-6
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-10-15-image2-reference-subset"
    after: "4f6ddeca5e2788a2f8d74ca013903ec1ddf2bdabf2f4d31e578a2d8d431e8755"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-10-15-image2-reference-subset"
    after: "323970f1f63c357ef3cbde5404bfcc519aa8708c7256f7bc472c110798db66b5"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-10-15-image2-reference-subset"
    after: "67ceaa07ec2c12868b5226a41873228bf93ee242655532246110969a7b086c90"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Image2 job events stay valid. GPT Image 2 still uses modelV2. GPT Image 2.5 and Sunburst still use model. Nano Banana 2.1 still uses modelV3. A GPT Image 2.6 selection uses modelV4 and is the only selection the writer emits at HD 1K. The shared Image2HdSize alias also adds 1K to older model, modelV2, and modelV3 HD arms and to snapshot.imageSize. Writers and isImage2ModelSelection still reject 1K on every model except gpt-image-2.6, whose only legal size is 1K. Current readers take the newest present model field. Older readers ignore optional modelV4. The events stay ignorable. SESSION_FORMAT_VERSION stays unchanged. The image2_history domain stays version 3; its row schema still follows each model's capability list, so stored rows for other models still reject 1K.

<a id="verification"></a>
## Verification

pnpm exec vitest run on image2-mode.spec.ts, entitlements.spec.ts, subjects.client.spec.ts, entitlements.client.spec.ts, composer.client.spec.tsx, and gen-entitlement-catalog.spec.ts passed (248 tests). pnpm exec tsc -b packages/media/image2-mode --pretty false --force passed. Browser and live vendor e2e were not run.

<a id="dev-note"></a>
## Dev Note

None.
