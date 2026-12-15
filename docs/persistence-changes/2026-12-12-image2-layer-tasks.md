---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-12-image2-layer-tasks

English | [中文](2026-12-12-image2-layer-tasks.zh.md)

## Summary

Records Image2 layer attempts and associates completed stacks with their attempt number.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-12-image2-layer-tasks
baseline: false
changes:
  - root: "event:image2/layer-task"
    previous: null
    after: "8ff571d3db2142d31fb78959b6c1abd88fd7ef816207e279ea8b59307d4434c4"
    decision: same-version
  - root: "event:image2/layers"
    previous: "2026-12-09-image2-native-layers"
    after: "16dc3f32c743fbe8c0990cc1b002680df9a0170bd06b460fee5f476788071f68"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The new task event is ignorable. Earlier readers skip it and still render completed stacks. The new reader treats a stack without an attempt number as a standalone result. Replay does not dispatch a provider request.

<a id="verification"></a>
## Verification

Recovery and retry tests are included. Local checks were not run at the operator’s request.

<a id="dev-note"></a>
## Dev Note

None.
