# Agent Note: Image2 scarf studio-fold template

Status: implemented

English | [中文](2026-09-15-image2-scarf-studio-fold-template.zh.md)

## Problem

Artists need the same scarf fold and composition across products without arranging every piece for another photograph. A prompt describing a rounded loop, even with a pose reference, allows different loop openings, cross-band positions, hems, and camera angles.

## Decision

The built-in `tpl-scarf-fold` card prepends a fixed neutral scarf master as reference image 1. The master derives from the supplied catalog photograph with its plaid and label removed; it is a generated reference, not a measured reconstruction. Product flat-lays follow in rail order, then subject-only images. Subject numbering includes the leading master. Send requires at least one product rail image and counts the master toward the six-image limit, leaving five product slots.

Applying the card selects `3:4` and four results. The prompt requests material replacement on the master while preserving its silhouette, fold overlaps, framing, background, camera, and light for every result. Product images supply pattern scale relative to cloth width, colors, weave, and fringe appearance. The prompt does not request camera or lighting variations.

The [Image2 client compilation rule](2026-08-21-generate-image-and-image2-mode.md) remains unchanged: the Host receives ordinary images and text, admits the master into attachment storage, and preserves its position in history for re-rolls and slot retries. Saved inspiration cards retain text and settings, not the built-in master or minimum-image rule; the built-in card owns this workflow.

## Alternatives considered

**Longer pose descriptions.** They constrain a class of folds without specifying fixed geometry. Requests for extra volume or slight camera variations conflict with the intended consistency.

**A colored pose image after product photos.** It requires the model to separate the original product's plaid and label from its geometry. A neutral master placed first makes the intended edit target explicit, without claiming the vendor gives the first image a guaranteed priority.

**Mask or depth parameters.** The current MONO_IMAGE request supports neither. Adding unused fields would not constrain the result. A provider with verified structural controls is required before exposing such settings.

**A fixed 3D fold with mapped product textures.** It can keep geometry and camera deterministic but needs an authored model and complete texture inputs. The current photo-reference workflow does not promise that precision.

## Consequences

The master and prompt provide visual guidance, not a pixel lock. Generated master geometry and product pattern scale, yarn texture, and fringes require visual review. One successful sample does not establish batch reliability; the built-in image-tool trial is not evidence for the configured MONO_IMAGE vendor.

Composer tests cover the leading master, subject numbering, missing product rejection, and the six-image cap. The opt-in [live acceptance test](../../../../apps/web/tests/image2-scarf-live.e2e.ts) uses the shipped Host composition and configured vendor to save two results for manual review; its assertions prove generation and persisted reference order, not visual fidelity.

Two live GPT Image 2.5 results complete through MONO_IMAGE and preserve the master as the first stored reference. Visual inspection still finds different motif scales, yarn textures, fringes, and local folds between the outputs; this is not acceptance evidence for identical product shots.
