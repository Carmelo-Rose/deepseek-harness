---
kind: upgrade-guide
description: "Luopan publishes scored algorithm batches separately and imports buyer trials into a private database."
---

# Publishing recommendation sources

English | [中文](guide.zh.md)

## Change

The recommendation page reads frozen Grok review sheets and algorithm batches delivered to the tenant. A batch with another source tag is ineligible for publication and operator reads. Existing published Grok cards retain their addresses and complete report rows.

## Migration

1. Import formal Grok review sheets with the default source, `grok`. Check any custom-tagged sheet before explicitly publishing it as a formal review.
2. For algorithm results, run `pnpm luopan:import-picks --algorithm --date YYYY-MM-DD --category <category> --copy <read-only-copy>` after the source report is marked published. Supply the production picks database and gateway delivery options from the [publisher instructions](../../../../packages/experimental/luopan-report/README.md).
3. Route real buyer trial handoffs to the [private importer](../../../../packages/experimental/luopan-report/scripts/sync_buyer_trials.py) with a dedicated SQLite file. Use a test tenant and synthetic data to verify that official cards and the tenant's saved picks survive reopening the application.
