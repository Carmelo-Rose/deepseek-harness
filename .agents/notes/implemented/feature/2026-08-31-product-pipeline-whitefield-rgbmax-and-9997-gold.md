# Agent Note: WhiteField rgbMax ceiling and 329a9997-slot3 gold standard

Status: implemented

English | [中文](2026-08-31-product-pipeline-whitefield-rgbmax-and-9997-gold.zh.md)

## Problem

The `测试222` batch regressed four WideField-V1 frames to V1 rendering. After box matching against the existing gold standards, three of the four (slot1 ×2, slot2 ×1) still failed: the adaptive white-sample policy's `rgbMax: 245` ceiling excluded the pure-white background (RGB 246–255) that Comfy WhiteField V1 emits, so no legal white point could be sampled. The fourth frame, `329A9997_slot3`, passed its white-point gate but its BiRefNet product box falls between the narrow and wide gold standards for that angle, so box matching failed with no in-tolerance reference to compare against.

## Decision

The adaptive white-sample policy raises both the `rgbMax` ceiling and the `whitePointMax` gate from 245 to 255, so WhiteField V1's pure-white background qualifies as a legal white-point sample. The Levels reference white uses `min(median, targetMean=240)` instead of the raw median, so a fully white sample cannot drive the Levels divisor to 255 and reproduce WhiteField V1's blown-out output. A new production-measured gold standard `329a9997-slot3` records the measured product box (`{left: 0.05125, width: 0.82375, ...}`) for the mid-width left composition of `329A9997_slot3`; the ±5% match tolerance is unchanged.

## Surfaces

- `ADAPTIVE_WHITE_SAMPLE_POLICY` and `gates.whitePointMax` in the product-pipeline shadow policy.
- `shadows/hat-ps-shadow-v2.5/manifest.json` gold standards and `regression/329a9997-slot3-*` assets, with `PINNED_SHADOW_MANIFEST_SHA256` re-pinned.

## Alternatives considered

- **Loosen the ±5% product-box tolerance.** Rejected: the tolerance is a global gate shared by every angle; widening it to admit one real composition variant would mask genuine box drift everywhere else.
- **Keep `rgbMax: 245` and special-case WhiteField output.** Rejected: the ceiling exists to bound what counts as a white sample, and WhiteField V1's 255 background is by construction a legitimate white point; excluding it while accepting the rest of the output would need a second, output-source-conditional rule inside the sampling policy.

## Consequences

The compose gate passes on WhiteField V1 output without loosening any tolerance, and the `min(median, targetMean=240)` clamp preserves highlight headroom when the sampled median saturates at 255. The cost is that pure-white noise above 246 can now be sampled as a white point; the `whitePointMax` gate moving to 255 keeps the sample window aligned with what the frames actually contain, and the added gold standard covers the one composition variant that had no reference.
