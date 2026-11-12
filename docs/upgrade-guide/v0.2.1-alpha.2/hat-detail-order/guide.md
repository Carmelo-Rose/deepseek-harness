---
kind: upgrade-guide
description: "Automatic hat detail pages require reliable brim, front, strap and crown classification instead of coverage-based ordering."
---
# Automatic hat detail pages require four recognizable parts

English | [中文](guide.zh.md)

## Change

Hat templates place automatically detected detail crops in brim, front decoration, rear strap and crown order, with the crown repeated in the top banner. These pages previously used colour and coverage order. Automatic crops now require the configured vision provider and a reliable photograph of each part. Missing parts or unavailable vision fail the detail page while other completed pages remain available. Explicit `x_N` inputs retain numeric order; runs without automatic crops retain whole-product fallback.

## Migration

1. Enable `angleVisionEnabled` in the product-pipeline configuration, configure the `angleVisionApiKeyEnv` credential, and verify that the configured endpoint and model can classify images. Existing vision confidence, timeout, reference image and `cloudMainSourceVisionMaxTokens` settings apply.
2. Supply recognizable brim, front, rear strap and crown photographs, or name the intended photographs `x_1.jpg` through `x_4.jpg` in that order to bypass automatic ordering.
3. Retry the template's detail presentation page and verify its four cells and crown banner. Include any other incomplete pages reported by the result.
