---
kind: upgrade-guide
description: "Product template previews are authenticated image URLs instead of inline data URLs."
---

# Product template preview URLs

English | [中文](guide.zh.md)

## Change

The `productPipeline.listTemplates` remote returns authenticated image URLs in `preview` and `previews` instead of inline data URLs. The card URL serves a thumbnail; page URLs serve full images. URLs identify a validated file version and are available after a successful catalog read.

## Migration

1. Render the returned URLs as image sources or fetch them through the authenticated Host connection; do not parse them as Base64 data URLs.
2. Refresh the catalog when a template changes, then confirm its card and enlarged pages load with the new URLs.
