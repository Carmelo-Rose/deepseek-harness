---
kind: upgrade-guide
description: "Product-compliance reports retain the reference size unit, which older report readers do not accept."
---

# Product-compliance material scope and reference units

English | [中文](guide.zh.md)

## Change

New folder and file inspections cover the submitted materials. Unsubmitted titles, main images, SKUs and details do not create missing-section findings; link collection still checks all four sections. SKU-marked files directly inside a main-image directory are classified as SKUs. Existing reports retain their saved classifications and findings.

The `masterSizeDefaultUnit` setting accepts `mm`, `cm` or `m` and defaults to `cm`. It applies only to reference-workbook dimensions without an explicit unit. New `masterRecord` values retain `sizeDefaultUnit`; older strict report readers reject this field. New readers accept older records without inventing a missing unit. Reference versions include the sheet, rows and default unit, so changing those settings requires a new inspection.

## Migration

1. Back up the `product_compliance` storage domain before upgrading. Run the updated inspection service and client together. Do not pass newly written reports to older application versions; use a separate storage directory if a rollback is required.
2. Review the `@deepseek-ai/dsh-product-compliance` configuration in your `cordis.yml` or overlay. Keep `masterSizeDefaultUnit: cm` when bare workbook values mean centimetres, or set `mm` or `m` to match the workbook. Explicit cell units take precedence; this setting does not supply missing units in product evidence.
3. Resubmit the intended folder selection to apply the corrected classification, Logo review and failure scope. Old reports remain readable with their original facts; opening them does not remove earlier missing-title, missing-SKU or duplicate Logo failures. Historical failures without a reliable rule scope remain conservative.
4. Verify a new report: submitted SKU images appear as SKUs; omitted material sections do not count as missing; main-image Logo position is not applicable when no main images were submitted. In **Workbook reference**, confirm the original reference value and its saved default unit. Unreadable submitted files must remain unchecked; a rule-specific review failure must not mark unrelated checks unfinished.
