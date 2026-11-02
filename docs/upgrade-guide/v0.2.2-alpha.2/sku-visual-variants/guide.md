---
kind: upgrade-guide
description: "SKU generation requires a vision classifier that distinguishes product designs."
---

# Configure visual SKU identification

English | [中文](guide.zh.md)

## Change

SKU generation identifies variants from body colour, logo colour, patterns and lettering across the original photographs. It no longer merges variants solely by whole-product average colour. New SKU jobs require the source-vision endpoint and credential configured by `angleVision*`; this also applies to `range: sku` and local-main deployments. Missing credentials or unresolved variants fail SKU publication and retain existing SKU files. Detail-page colour grouping is unchanged.

## Migration

1. Enable `angleVisionEnabled` and configure `angleVisionBaseUrl`, `angleVisionModel` and the credential named by `angleVisionApiKeyEnv` in the product-pipeline deployment. The model must accept multiple image references. Review `skuVisionMaxImages` (60 by default) and `skuVisionMaxTokens` (4096 by default) for the complete original batch.
2. Start a new SKU job for products whose similar body colours contain different logos or designs. Supply a complete front or oblique photograph showing each design. Existing completed jobs retain their saved outputs.
3. Confirm that every distinct design has a SKU and that ambiguous identification preserves the previous SKU directory. A partial result reports failed image names and attempts; the result card prepares a main-only retry for explicitly failed images when the user clicks its retry action.
