# Agent Note: Approve hat-ps-shadow-v2.5 slots 5 and 6

Status: implemented

English | [中文](2026-09-02-product-pipeline-slot56-shadow-presets.zh.md)

## Problem

Slots 5/6 were reserved in angle resolution (`isPendingShadowAngleSlot`) and Ark vision mapped right-oblique shots to `null`. Downloads reference JPGs (`*_slot1` → slot 5, `*_slot2` → slot 6) that needed approved presets, gold standards, and regression PNGs so calibrated compose replaces silent WhiteField V1.

## Decision

- `APPROVED_SHADOW_ANGLE_SLOTS` and the reference/vision vocabulary cover slots 1–6; the `isPendingShadowAngleSlot` / `silentV1` pending path is removed.
- `hat-angle-slot-5` / `hat-angle-slot-6` adaptive presets live in `manifest.json` (ROI mirrors slot 1/2: y=480 h=320 and y=277 h=569).
- Four BiRefNet-measured gold standards per slot from local JPG plates; PSD paths reuse the slot 1/2 templates (`329a8208` / `329a8209`).
- `classifyProductAngleSlot56Vision` resolves 5 vs 6 disputes as a binary classifier; the main classifier emits slots 5/6 instead of `null` for right obliques.
- Reference corpus: `PRODUCT_ANGLE_REFERENCE_ROOT/slot5` and `slot6` (four JPGs each).

## Alternatives considered

- **Keep the reserved silent-V1 path until more preset assets ship.** Rejected: downloads already reference the slot 5/6 JPGs, and silent V1 writes no `fallbackReason`, so a compose gap stays invisible.

## Consequences

Right-oblique frames compose through calibrated presets for all six slots instead of silently keeping WhiteField V1. The package carries four gold standards and a regression PNG per new slot, and 5 vs 6 prototype disputes add one binary Ark call when vision is configured.

## Testing

`export-slot56-gold-regression.ts` + `patch-manifest-slot56.ts` generated the regression hashes and product boxes; `calibrated-shadow.spec.ts` replays the slot 5 regression input through `hat-angle-slot-5`, and `angle-resolve.spec.ts` parses `右侧主图斜视角` / `_slot6` filename tokens to slots 5/6.
