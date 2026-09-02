# Agent Note: Prototype angle matching before Ark vision

Status: implemented

English | [中文](2026-09-01-product-pipeline-prototype-angle-matching.zh.md)

## Problem

Unlabelled `原图` frames need slot 1–4 assignment for `hat-ps-shadow-v2.5` without requiring `_slot` filename tokens. Ark vision alone misclassified near-front oblique shots (slot 1 vs slot 2) and timed out on `doubao-seed-evolving`. A labelled reference corpus already exists on NAS under `测试222/slot1` … `slot4`.

## Decision

Add a local prototype matcher (`angle-prototype.ts`) that fingerprints each frame with sharp geometry and colour-grid features, builds per-slot centroids from `angleReferenceRoot`, and resolves angles when cosine margin and top-score thresholds pass. Slot 1/2 pairs use a relaxed `0.0001` margin when centroids tie within the global `0.02` gate. `resolveProductAngleAsync` runs manual → filename → prototype → slot 1/2 binary Ark → full Ark. Tight slot 3 front frames that fail adaptive white sampling in the preset ROI fall back to an upper-band white sample before compose aborts.

## Surfaces

- `angle-reference.ts`, `angle-prototype.ts`, `angle-resolve.ts`, `main.ts`, `pipeline.ts`, `index.ts`: runtime waterfall and cordis config (`angleReferenceRoot`, `anglePrototype*`).
- `scripts/benchmark-angle-classification.ts`: leave-one-out accuracy on the reference corpus or `--eval <folder>` against filename-labelled stems; optional `--ark`.
- `.env` / `examples/web-cordis/product-pipeline.cordis.yml`: `PRODUCT_ANGLE_REFERENCE_ROOT` for NAS corpus; `测试222` is reference-only, not a publishable product folder.

## Alternatives considered

- **Ark-only with richer prompts.** Rejected as the primary path: high-confidence slot 1/2 confusion and 90s timeouts on evolving remain.
- **Ship DINOv2 in-process.** Deferred: adds heavy runtime deps; sharp prototypes are the first measurable baseline on the existing corpus.

## Consequences

Operators still omit `_slot` tokens. First `run` loads and caches centroids from the NAS corpus (~150 images). Tuning `anglePrototypeMinMargin` / `anglePrototypeMinSimilarity` trades Ark calls against misclassification. Future DINOv2 or few-shot Ark can replace the fingerprint extractor without changing the waterfall contract.
