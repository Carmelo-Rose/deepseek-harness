---
kind: upgrade-guide
description: "Image2 retires GPT Image 2.5 and 2.5 Sunburst and requires matching role entitlements for their replacements."
---

# Migrate Image2 roles from GPT Image 2.5

English | [中文](guide.zh.md)

## Change

Image2 uses GPT Image 2.6 at 1K in place of GPT Image 2.5. Opaque 2.5 Sunburst settings move to the same size on 2.6 Sunburst. The transparent-background template and saved transparent 2.5 Sunburst settings use GPT Image 2 HD 4K. History keeps the original models, and jobs with accepted task IDs finish on their original routes.

## Migration

1. Update any hand-maintained `entitlement-policy` overlay. In `allow.image2.model`, replace `gpt-image-2.5` with `gpt-image-2.6` and add `1K` to any explicit `allow.image2.hdSize` list. Transfer the matching `dailyLimits.image2.model` entry when the replacement has no existing limit.
2. Replace `gpt-image-2.5-sunburst` with `gpt-image-2.6-sunburst` in the primary list and transfer its limit where needed. Grant `gpt-image-2` and `4K` to roles that need the transparent-background template. Replace any intended `gpt-image-2.5` comparison grant with `gpt-image-2.6` under `image2.referenceModel` and give it 1K access.
3. After updating the role, reopen Image2 and confirm its available models and resolutions. For roles that generate transparent images, open the transparent-background template and confirm it selects GPT Image 2 HD 4K.
