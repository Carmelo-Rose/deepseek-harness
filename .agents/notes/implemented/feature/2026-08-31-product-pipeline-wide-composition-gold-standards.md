# Agent Note: Wide-composition gold standards for slot 3 and slot 4

Status: implemented

English | [中文](2026-08-31-product-pipeline-wide-composition-gold-standards.zh.md)

## Problem

After adaptive white-point sampling unblocked the `测试222` batch, `329A4391_slot3` and `329A4493_slot4` still regressed to V1 rendering: their BiRefNet product boxes exceed the existing gold standards' ±5% tolerance. Slot 3's frame is a wider full-bleed composition than any recorded standard for that angle, and slot 4's product box sits further left and larger than its recorded standard, so neither frame has an in-tolerance reference despite a correct white point.

## Decision

Each frame gains one production-measured gold standard (`329a4391-slot3`, `329a4493-slot4`, and later `329a9759-slot3` for folder `123`) in `shadows/hat-ps-shadow-v2.5/manifest.json`, with product boxes taken from the WhiteField V1 + BiRefNet mask measurements: slot 3 at `width≈0.899`/`left≈0.05` and slot 4 at `width≈0.64`/`left≈0.18`. The ±5% global tolerance is unchanged, and `PINNED_SHADOW_MANIFEST_SHA256` is re-pinned over the added `regression/` assets.

## Surfaces

- `shadows/hat-ps-shadow-v2.5/manifest.json`: `goldStandards` and `regression/` entries, with `PINNED_SHADOW_MANIFEST_SHA256`.
- `tool-product-pipeline`: `renderProductSetJobOutput` prints the per-frame `MainRecord` summary, so a gold-standard fallback names the failed frame and its measured box.

## Alternatives considered

- **Loosen the ±5% product-box tolerance.** Rejected: both frames fail because their real compositions have no recorded reference, not because matching is too strict; widening the global gate would accept genuinely drifted boxes on every other frame.
- **Downscale or crop the frames to match the existing standards.** Rejected: the pipeline's contract renders the production frame as-is; pre-transforming inputs to satisfy a reference would move the variance into an invisible step instead of recording it.

## Consequences

Both compositions now have in-tolerance references, so they render through the V2 path instead of silently regressing to V1, and the per-frame `MainRecord` summary names the gold standard that each frame matches. `329a9759-slot3` extends the same pattern for a tall chain-accessory slot-3 frame (`height≈0.949`) in folder `123`. The cost is more regression assets and manifests to keep pinned, and the gold-standard set now encodes composition variants per angle, so future prompt or model changes that shift framing need new measurements rather than edits to these entries.
