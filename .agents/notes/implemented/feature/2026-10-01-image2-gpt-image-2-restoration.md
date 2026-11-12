# Agent Note: Restore GPT Image 2 in Image2

Status: implemented

English | [中文](2026-10-01-image2-gpt-image-2-restoration.zh.md)

## Problem

The Image2 catalog needs to expose the existing GPT Image 2 standard and 4K routes to users who have entitlement for them.

## Decision

The Image2 model menu includes `gpt-image-2` alongside `gpt-image-2.5` and `gpt-image-2.5-sunburst`. GPT Image 2 standard resolves to `gpt-image-2`; HD 4K resolves to `gpt-image-2-vip` and defaults the vendor `quality` field to `medium`. The default remains GPT Image 2.5 standard. Flare and Nano Banana 2 remain excluded from the primary menu; the earlier catalog decision is [here](2026-09-16-image2-model-catalog-trim.md).

Accounts with an entitlement policy see GPT Image 2 only when `image2.model` allows it, and see its HD route only when `image2.hdSize` allows `4K`. The image2 history domain stays at version 3 because the accepted selection adds a value without changing stored fields. Original Session event `model` fields keep their value set; GPT Image 2 uses optional `modelV2`, which older readers can ignore. `SESSION_FORMAT_VERSION` stays unchanged.

## Alternatives considered

**Make GPT Image 2 the default.** Rejected — restoring an available route does not change the current GPT Image 2.5 default.

**Restore every previously removed model.** Rejected — the requested route needs only GPT Image 2 and its existing 4K option.

## Consequences

Stored version 3 history rows that still carry GPT Image 2 are valid under the restored catalog. Rows already moved aside by `invalidRecords: 'backup-and-skip'` are not restored automatically. Accounts whose deployment policy omits GPT Image 2 or 4K continue to see only permitted options.
