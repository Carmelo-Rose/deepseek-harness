---
kind: upgrade-guide
description: "Product main images default to paid cloud refinement, and background jobs require durable admission."
---
# Cloud product main images and persistent tasks

English | [中文](guide.zh.md)

## Change

Product main images default to `mainBackend: cloud` with `cloudMainModel: gpt-image-2.5`; SKU retains local ComfyUI. Main-only requests therefore use paid cloud generation and require attachment storage and the configured source classifier. Explicit `comfyui` retains local main generation. Main/SKU-only scopes no longer need a detail template.

Background starts require jobs, storage-domain, Session projections, a ready workspace registry, and a durable Session writer. They persist vendor IDs, original hashes, deadline, publication facts, and completion acknowledgement. Unknown vendor acceptance requires manual checking before retry.

Entitlement metering uses the separate `entitlement_metering` v1 ledger with idempotent operation IDs. Its initial read-only import retains `entitlement_usage` v1 unchanged; an older runtime does not see subsequent balances. JobRegistry `read`, `kill`, and `remove` can return promises for persistent providers.

## Migration

Custom `Agent` implementations must expose `wakePending(): void`: wake only existing inbox work, defer behind active maintenance or cancellation, and suppress disposal wakes. Persistent completion delivery uses this method to wake a notice restored after a backend crash without inserting it again.

1. In the product-pipeline `cordis.yml` row, choose `mainBackend: cloud` and configure the image vendor and classifier. Set `mainBackend: comfyui` if local main generation is required. Confirm account model access and quota before enabling cloud generation.
2. Mount the durable job and Session services listed above and retain their configured storage. Await JobRegistry `read`, `kill`, and `remove` in custom consumers. Do not roll back after new metering begins without reconciling balances.
3. Use `range: main`, `sku`, or `main-sku` without a detail template; use `images` or `all` with an appropriate template. Confirm cloud eligible/pending counts and inspect the 800×800 outputs for natural shadow and product fidelity.
4. Restart the backend during one accepted test task, then query its original ID. Confirm one vendor submission, one successful-image charge, and one completion notice. Keep unknown submissions visible and verify their original vendor outcome before a manual replacement.
