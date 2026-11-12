---
kind: upgrade-guide
description: "Product compliance reports now retain their product-reference workbook record."
---

# Configure product reference checks

English | [中文](guide.zh.md)

## Change

Product compliance now checks product codes, materials, dimensions and operations approval against a configured workbook. New reports retain the reference version and matched row. Older reports remain readable, but older product-compliance versions do not accept the additional persisted report fields.

## Migration

1. Set `masterWorkbookPath` to an absolute path accessible to the Host, and set `masterSheetName` when the workbook uses a different worksheet. The default sheet is `2026秋冬款`.
2. Store complete workbook updates at that path and replace the file atomically after transfer. Confirm that a new report names the matched row or identifies missing reference data.
3. Preserve the report storage before upgrading. Do not point an older product-compliance version at storage containing new reports; use separate storage if you must run the older version.
