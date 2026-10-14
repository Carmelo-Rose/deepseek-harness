---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-10-14-cloud-product-main

English | [中文](2026-10-14-cloud-product-main.zh.md)

## Summary

Adds required cloud input, main planning, and product settlement events; extends product ranges and introduces product-owned recovery and idempotent entitlement metering domains.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-10-14-cloud-product-main
baseline: false
changes:
  - root: "event:productPipeline/cloud-input"
    previous: null
    after: "f7b6e0364117953c50eb65eb1fef17f005d58932119a51a396429b2ea2634c4b"
    decision: same-version
  - root: "event:productPipeline/job-end"
    previous: "2026-09-30-product-parameter-snapshots"
    after: "625eaecaefd33dbb517493022adc97a5c0fd027cdac1a27d04af8786f85e7462"
    decision: same-version
  - root: "event:productPipeline/job-settled"
    previous: null
    after: "ba23ecf2b69238f3910a2bdc4adfb8eb27b9883be101036085fc6600ab6b1989"
    decision: same-version
  - root: "event:productPipeline/job-start"
    previous: "2026-09-30-product-parameter-snapshots"
    after: "0d25ba511c805a814852b57e053ef23edb3da58d17c0af0d91e1b0efba64cd9d"
    decision: same-version
  - root: "event:productPipeline/main-plan"
    previous: null
    after: "bd4ebe5a542ca852b9badc97c4fa33ddd8bcc95e27607c0fb55dd25563bbb005"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing job-start and job-end meanings and historical Session generations remain unchanged. The current reader accepts existing records. New model inputs and settlement use new required event discriminators, so a reader whose known-event vocabulary lacks them refuses the Session instead of interpreting new backend/range semantics. Product jobs and entitlement metering each use new v1 domains. The metering provider copies legacy usage read-only on first creation and retains legacy bytes; older deployments do not see later balances and require reconciliation before rollback. Frozen released schemas and migrations are not overwritten.

<a id="verification"></a>
## Verification

Focused source-plane Vitest: 385 tests passed across product, image generation, entitlement, jobs, and affected consumers. Real Loader composition covers lost acceptance, original task ID recovery, native attachment recovery, individual service reloads, and publication-receipt failure; provider and current-event admission checks: 36 tests passed. Existing JSONL admission refuses unknown required records without truncation. Published main bytes and completion acknowledgements are checked against durable records.

<a id="dev-note"></a>
## Dev Note

None.
