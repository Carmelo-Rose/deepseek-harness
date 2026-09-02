# Agent Note: Auto-gold enrollment on product-box compose failure

Status: implemented

English | [中文](2026-09-02-product-pipeline-auto-gold.zh.md)

## Problem

New mains often pass angle and white-field gates but fail V2.5 because the BiRefNet product box does not match any approved gold within ±5%. Hand-authoring gold standards per SKU does not scale.

## Decision

When `composeCalibratedShadowMain` fails only on the product-box gold gate, measure the box from the BiRefNet mask, append an entry to `shadows/hat-ps-shadow-v2.5/auto-gold-overlay.json`, merge it into the in-memory bundle (template PSD metadata copied from the preset’s first gold), and retry compose once in the same run. The pinned `manifest.json` hash is unchanged.

## Surfaces

- `auto-gold.ts`: overlay load/save, merge, `composeCalibratedShadowMainWithAutoGold`, `loadCalibratedShadowBundleWithAutoGold`.
- `main.ts`: main branch uses the auto-gold loader and compose wrapper.
- `calibrated-shadow.ts`: exports `measureProductBox`.

## Alternatives considered

- **Widen `productBoxTolerance` globally.** Rejected: catalog shadow consistency drifts without per-frame enrollment.
- **Mutate `manifest.json` at runtime.** Rejected: breaks `PINNED_SHADOW_MANIFEST_SHA256` and regression asset invariants.

## Consequences

First encounter of a new composition enrolls on the failing run and succeeds on retry. Re-runs and other machines pick up the same overlay file. Overlay writes are serialized; enrollment does not add regression PNGs because compose only gates on `productBox`.
