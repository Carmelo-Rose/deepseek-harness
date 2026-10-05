# Agent Note: Image2 scarf studio-fold template

Status: implemented

English | [中文](2026-09-15-image2-scarf-studio-fold-template.zh.md)

## Problem

Artists need four catalog poses of the same scarf SKU from one send, without arranging every piece for another photograph. A prompt describing a rounded loop, even with a pose reference, allows different loop openings, cross-band positions, hems, and camera angles. Four parallel variants of one master only resample the same fold.

## Decision

The built-in `tpl-scarf-fold` card prepends four fixed scarf masters, in pose order 环扣横压摆, 环扣盘绕摆, 卷领垂幅摆, 环扣结摆. All four are neutral blanks derived from the supplied catalog photograph for that pose with plaid and label removed; the [neutral-master note](../bug-fix/2026-09-18-image2-scarf-neutral-pose-masters.md) owns why a patterned master is not used. The card carries a second, fringe-free set of those same poses behind its **围巾边缘** choice; the [edge-master note](2026-10-04-image2-scarf-edge-masters.md) owns that set and the detection that picks between the two. Product flat-lays follow in rail order, then subject-only images. Subject numbering includes the leading master each vendor call actually sees. Send requires at least one product rail image and counts that one master toward the six-image cap, leaving five product slots.

Applying the card selects `3:4` and four results and locks the count control. One send maps output slot `i` onto master `i`: the composer sends `slotMasterCount: 4` with the four masters then the product photos; the Host stores that count on the history row; the kernel sends `slotReferenceImages[i] = [master_i, ...products]`. A slot retry and a whole-job re-roll replay the same mapping. The prompt requests fabric replacement on that slot's master while preserving its silhouette, fold overlaps, framing, background, camera, and light, and states four fixed poses in one send. Product images supply pattern scale relative to cloth width, colors, weave, and the edge construction.

The [Image2 client compilation rule](2026-08-21-generate-image-and-image2-mode.md) still holds: the Host receives ordinary images and text. Saved inspiration cards retain text and settings, not the built-in masters or the locked four-pose rule; the built-in card owns this workflow.

## Alternatives considered

**Longer pose descriptions.** They constrain a class of folds without specifying fixed geometry. Requests for extra volume or slight camera variations conflict with the intended consistency.

**A colored pose image after product photos.** It requires the model to separate the original product's plaid and label from its geometry. A master placed first makes the intended edit target explicit, without claiming the vendor gives the first image a guaranteed priority.

**Four stochastic variants of one master.** That was the previous `variants: 4` behavior. It cannot produce four poses, because every slot shares one prompt and one reference list.

**Mask or depth parameters.** The current MONO_IMAGE request supports neither. Adding unused fields would not constrain the result. A provider with verified structural controls is required before exposing such settings.

**A fixed 3D fold with mapped product textures.** It can keep geometry and camera deterministic but needs an authored model and complete texture inputs. The current photo-reference workflow does not promise that precision.

## Consequences

The masters and prompt provide visual guidance, not a pixel lock. Generated geometry and product pattern scale, yarn texture, and fringes require visual review. One successful sample does not establish batch reliability; the built-in image-tool trial is not evidence for the configured MONO_IMAGE vendor.

Composer tests cover the four leading masters, locked count, subject numbering, missing product rejection, and the six-image cap per vendor call. The opt-in [live acceptance test](../../../../apps/web/tests/image2-scarf-live.e2e.ts) uses the shipped Host composition and configured vendor to save four pose results for manual review; its assertions prove generation, `slotMasterCount`, and persisted reference order, not visual fidelity.
