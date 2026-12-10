---
kind: upgrade-guide
description: "Image2 retires GPT Image 2 and GPT Image 2.6 Flare. Replace their explicit role grants."
---

# Migrate Image2 roles from GPT Image 2 and 2.6 Flare

English | [中文](guide.zh.md)

## Change

Image2 restores GPT Image 2.5 Standard and 2.5 Sunburst. New runs from GPT Image 2 settings use 2.5 Standard or 2.5 Sunburst at the recorded HD size and background. The transparent-background template uses 2.5 Sunburst HD 4K. GPT Image 2.6 Flare settings use 2.6 Sunburst at the recorded size. History keeps the original models, and jobs with accepted task IDs finish on their original routes.

## Migration

1. Update manually maintained `entitlement-policy` overlays. Replace `gpt-image-2` in `allow.image2.model` with `gpt-image-2.5` for standard use, or grant `gpt-image-2.5-sunburst` and `4K` for HD and transparent output. Replace `gpt-image-2.6-flare` with `gpt-image-2.6-sunburst`. Use `gpt-image-2.5` in place of `gpt-image-2` in `allow.image2.referenceModel`.
2. Move explicit `dailyLimits` to the replacement ids where needed. When granting both 2.5 routes, assign their limits according to the intended role allowance. Reopen Image2 to confirm the allowed models. For transparent output, confirm the template selects GPT Image 2.5 Sunburst HD 4K.
