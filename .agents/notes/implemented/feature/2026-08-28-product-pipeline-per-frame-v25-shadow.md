# Agent Note: Product-pipeline per-frame V2.5 shadow angle resolution

Status: implemented

English | [中文](2026-08-28-product-pipeline-per-frame-v25-shadow.zh.md)

## Problem

V2.5 calibrated shadow previously required a colorway to ship exactly six main images, mapping them to slots by `index + 1`. Operations materials routinely arrive with non-standard counts (1, 4, 7, …), so usable image sets could not enter V2.5. `humanAngleLabel` describes the preset, not the captured shooting angle; projecting to the wrong slot degrades the result more than keeping WhiteField V1.

## Decision

Calibrated shadow angle resolution is per-frame: manual override > filename token > vision recognition (stub). A colorway's image count is no longer a V2.5 admission condition.

- **Slot 5/6**: the manifest has no slot 5/6 presets, golden targets, or regression assets yet. Assignments resolving to slot 5/6 stay on V1 **without** writing `fallbackReason` (`silentV1`); presets and fallback copy land once the assets are ready. See `isPendingShadowAngleSlot()` and `buildCalibratedShadowAssignments()`.
- **Filename parser**: `parseAngleFromFilename()` is a provisional rule carrying `TODO(product-pipeline): 文件名/人工角度标注规范待业务确认`. It supports the four manifest Chinese angle labels and the `_slotN` / `_angle-N` / `_aN` tokens.
- **Vision**: `resolveProductAngleAsync()` calls Ark `chat/completions` when `angleVisionEnabled` is true and `ARK_API_KEY` (or `angleVisionApiKeyEnv`) is set, defaulting to `doubao-seed-2.0-lite`. Low-confidence or unmapped angles keep WhiteField V1.
- **MainRecord** gains `angleSource`, `detectedAngleLabel`, and `angleConfidence` for UI and manual review.

## Alternatives considered

**Keep the six-equal-image colorway gate with `index + 1` mapping.** Rejected: operations materials at 1/4/7 images stay blocked, and `humanAngleLabel` is a preset description, not a real shooting angle.

**Treat `humanAngleLabel` as authoritative for assignment.** Rejected: preset labels describe the intended slot, not the captured angle; a wrong-slot projection is worse than the existing V1 assignment.

## Consequences

Non-standard colorway counts no longer block V2.5 participation. Unmapped angles degrade to V1 with `fallbackReason` (except the silent V1 slots), vision classification is opt-in via environment configuration, and the angle provenance fields make the assignment reviewable in the UI.