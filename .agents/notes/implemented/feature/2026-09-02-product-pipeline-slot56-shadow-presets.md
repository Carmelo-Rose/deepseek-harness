# Product pipeline: approve hat-ps-shadow-v2.5 slots 5 and 6

## Problem

Slots 5/6 were reserved in angle resolution (`isPendingShadowAngleSlot`) and Ark vision mapped right-oblique shots to `null`. Downloads reference JPGs (`*_slot1` → slot 5, `*_slot2` → slot 6) needed approved presets, gold standards, and regression PNGs so calibrated compose replaces silent WhiteField V1.

## Change

- `APPROVED_SHADOW_ANGLE_SLOTS` and reference/vision vocabulary now cover slots 1–6; removed `isPendingShadowAngleSlot` / `silentV1` pending path.
- `hat-angle-slot-5` / `hat-angle-slot-6` adaptive presets in `manifest.json` (ROI mirrors slot 1/2: y=480 h=320 and y=277 h=569).
- Four BiRefNet-measured gold standards per slot from local JPG plates; PSD paths reuse slot 1/2 templates (`329a8208` / `329a8209`).
- `classifyProductAngleSlot56Vision` binary classifier for 5 vs 6 disputes; main classifier emits slots 5/6 instead of null for right obliques.
- Reference corpus: `PRODUCT_ANGLE_REFERENCE_ROOT/slot5` and `slot6` (four JPGs each).

## Evidence

- `export-slot56-gold-regression.ts` + `patch-manifest-slot56.ts` generated regression hashes and product boxes.
- Manual check: `listAngleReferenceImages` lists slots 1–6; `cap_slot5` assigns `hat-angle-slot-5`; `1-slot5` regression input composes through slot 5 preset.
