# Agent Note: Product pipeline paid-slot masters, hero colourways, and the scarf shelf

Status: implemented

English | [中文](2026-09-19-product-pipeline-slot-masters-and-scarf-shelf.zh.md)

## Problem

The [shelf decision](2026-09-14-product-template-brand-shelf.md) shipped hat bundles only; its own text records that the scarf shelf still needs authored assets. Scarves compound the shape gap: they need detail-only sets, and the pipeline's main branch stays calibrated for caps. Authoring the scarf shelf forces the paid-slot model to grow beyond `framing`.

Two paid-slot gaps already existed for any future style. Colourway distribution covered every paid slot, so a hero or still-life page inherited a colourway instead of staying on the primary one. And a generated page could not reference a fixed identity: the kernel README's "no subject library" limitation meant model consistency across slots was not guaranteed, and the original-model scarf sets required the same person on every model page.

Composition was a single cover-fit crop. Scarf page layouts are plate artwork fixed at exact page size, and the photograph inside must be contained and underlayed, not cropped to fill.

## Decision

`modelSlots[id]` extends from `{ framing }` to a validated `ProductModelSlot` with four optional members, all checked by bundle validation before generation:

- `master: { asset, role: 'pose' | 'person', padToAspectRatio? }` — the asset is read at validation time and must be manifest-hashed. The master becomes reference image 1, ahead of the product references, and only establishes geometry: the prompt keeps "product fidelity highest priority" and products stay the sole authority for appearance. `role: 'person'` additionally instructs preserving the reference person, face, hair, clothing, pose, background and lighting; `role: 'pose'` instructs preserving fold geometry, camera, backdrop and lighting while never sourcing colour, pattern, weave, label or fringe from the master. `padToAspectRatio` optionally sends that master on the standard ratio canvas the paid request asks for, and requires the master to be the size the slot page crops from; [the authored-local-pages note](2026-10-18-product-pipeline-authored-local-pages-and-padded-masters.md) owns that geometry and the prompt clause it adds.
- `color: 'distributed' | 'hero'` — colourway distribution covers `distributed` slots only; a `hero` slot stays on the primary colourway.
- `photo: { left, top, width, height, background, overlay? }` — contain-mode photograph placed at the page region on the given background, then a page-sized overlay composited on top; the overlay asset is manifest-hashed and must match the slot page dimensions exactly. In this mode the generated image is never cropped. Without `photo`, the legacy cover-fit + frame-extend path is unchanged.
- `identityFrom: '<page id>'` — names another paid portrait whose completed JPEG becomes this page's reference image 1; [the generated-page identity note](2026-09-20-product-pipeline-generated-page-identity.md) owns that decision, its two-pass ordering, and its invalidation rules.

`buildModelPrompt` shifts product references to start at image 2 when a master is present and prepends a master-reference clause; without a master the prompt is byte-identical to the previous product-first form. `validateTemplateBundle` additionally requires a detail design for any slot declaring `master` or `photo`, rejects off-page photo regions, unreadable masters, missing manifest entries, and wrong-size overlays, and makes `careAsset`/`careHeight` optional except where a `care-tiled` slot demands them (scarf bundles have no tiled display page).

The Shomarne scarf bundles `scarf-original-v1` and `scarf-new-model-v1` are no longer packaged. Detail pages can still declare `master` and `photo`.

## Alternatives considered

**Give hero pages no special colourway and keep every slot in the distribution.** Rejected: a hero or detail page would take a non-primary colourway and fight the primary-colour still life on adjacent pages.

**Reuse the generated model image as identity for later pages (a per-slot subject).** Rejected in this decision and [shipped later](2026-09-20-product-pipeline-generated-page-identity.md) as `identityFrom`, once a style with no supplied person needed it: this decision promised no cross-page identity, and only an external master kept the product references the sole authority for appearance. The README limitation now reads "a per-slot person master or a paid portrait named by `identityFrom` can supply an identity reference; model consistency across slots is not guaranteed" instead of forbidding identity references entirely.

**Fold masters into the product reference set.** Rejected: the product-fidelity clauses would then treat the person's clothing and colours as product authority; the master must precede the products and be explicitly non-authoritative for product appearance.

**Keep one rendering path and let authors emulate plate layouts with the legacy crop.** Rejected: plate overlays are exact-page artwork; a generic cover-fit cannot respect their layout, so the photo region and page-sized overlay with exact-size validation exist as a distinct compositing path.

**Trust authored bundles without reading master or overlay bytes.** Rejected: off-page regions, unreadable masters and wrong-size overlays silently corrupt pages; validation now decodes those assets and fails loud.

## Consequences

- Scarf pages render through contain-mode photo regions underlayed by plate overlays; legacy hat slots keep the cover-fit frame path unchanged.
- Colourways distribute only over portrait slots that are not `hero`. A `hero` page excludes itself from `allocateModelSlots` and never consumes a ranking slot.
- A fixed information page is copied byte-for-byte and pinned in `manifest.json`. Its copy is a fixed business output, not model-visible generation.
- `validateTemplateBundle` now decodes master and overlay assets, so `listTemplates` pays a sharp decode for bundles that declare them.
- A person reference never supplies product colour, pattern, weave, label or fringe. The example scarf bundles that illustrated masters and generated identity are no longer packaged.
- Detail publication scopes recovery by workflowId, so two workflow ids for the same product keep separate staging trees and never mix pages.

## Testing

`packages/media/product-pipeline/tests/slot-masters.spec.ts` covers master roles, hero exclusion, photo-region composition, and validation rejections (unverified assets, off-page photo, wrong-size overlay, damaged master). `detail-publication.spec.ts` separates recovery trees for two workflow ids. `templates.spec.ts` asserts the remaining shelf counts. The `product-template-range` session snapshot replays generation 4 with `hat-closeup-ulzzang-v2`; generation 3 uses `scarf-universal-v1`.