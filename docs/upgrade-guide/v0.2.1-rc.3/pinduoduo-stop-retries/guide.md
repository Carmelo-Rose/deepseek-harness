---
kind: upgrade-guide
description: "Pinduoduo preview inspection removes the stop-heading retry setting."
---

# Remove the Pinduoduo stop-heading retry setting

English | [中文](guide.zh.md)

## Change

Pinduoduo inspection collects the full detail sequence instead of stopping at the product-parameter heading. The `pddStopModelRetries` product-compliance setting is removed because heading detection is no longer used.

## Migration

1. Remove `pddStopModelRetries` from product-compliance entries in your `cordis.yml` and overlays.
2. Start the updated profile and check that its product-compliance configuration loads. Inspect a Pinduoduo product and confirm that the report includes the full detail sequence or identifies missing images.
