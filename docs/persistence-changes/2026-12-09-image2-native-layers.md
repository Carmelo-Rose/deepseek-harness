---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-09-image2-native-layers

English | [中文](2026-12-09-image2-native-layers.zh.md)

## Summary

Records completed Image2 layer splits with their source, ordered attachments, and provider.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-native-layers
baseline: false
changes:
  - root: "event:image2/layers"
    previous: null
    after: "879dd8068190ae64277b6d13594115138bbd5c1f41d0b54d1183325d06309bbb"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The new event is ignorable. Existing logs have no layer events and continue to replay. Earlier readers can skip completed layer results without changing messages or jobs.

<a id="verification"></a>
## Verification

Local tests and checks were skipped at the operator’s request. Production verification is pending.

<a id="dev-note"></a>
## Dev Note

None.
