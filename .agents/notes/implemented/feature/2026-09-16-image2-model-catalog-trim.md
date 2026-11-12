# Agent Note: Image2 catalog excludes Flare and Nano Banana 2

Status: implemented

English | [中文](2026-09-16-image2-model-catalog-trim.zh.md)

## Problem

Image2 keeps a focused single-vendor catalog. The current exclusions are `gpt-image-2.5-flare` and `nano-banana-2`; [the GPT Image 2 route](2026-10-01-image2-gpt-image-2-restoration.md) records the restored standard and 4K choices.

## Decision

Image2 stays on MONO_IMAGE and keeps `gpt-image-2.5` as its default and unstable-model downgrade target. `gpt-image-2.5-flare` and `nano-banana-2` remain outside the primary catalog. [GPT Image 2.6](2026-11-06-image2-gpt-image-2-6.md) is in the catalog at HD 1K. The transparent-background template uses sunburst HD 4K. Deployment-owned entitlement policies decide which catalog models and HD sizes each account can use.

A brief Seedream/Ark dual-vendor experiment was reverted before shipping; Image2 stays on MONO_IMAGE only. Workspace `image2_history` moves to domain version 3 so rows that still name a retired selection (including Seedream) are rejected on open; local media must be deleted or scrubbed, and the domain uses `invalidRecords: 'backup-and-skip'` so a single bad row does not block startup when the backend can move documents aside.

## Alternatives considered

**Add Volcengine Ark Seedream beside the trim.** Rejected for this change — product kept only the catalog cut.

**Add another vendor while trimming the catalog.** Rejected — Image2 remains on its existing MONO_IMAGE provider.

## Consequences

History rows that name Flare, Nano Banana 2, or another retired UI model fail selection validation on regenerate. The kernel still accepts vendor model strings outside the Image2 UI catalog when deployment entitlements allow them.

## Testing

`packages/media/image2-mode` and `packages/client/ui-image2` own the model and entitlement expectations. The generated entitlement catalog lists the model and HD-size vocabulary from the shared Image2 types.
