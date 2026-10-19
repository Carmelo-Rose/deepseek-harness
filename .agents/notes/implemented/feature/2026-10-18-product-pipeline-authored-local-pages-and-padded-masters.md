# Agent Note: Product pipeline authored local pages and padded master references

Status: implemented

English | [中文](2026-10-18-product-pipeline-authored-local-pages-and-padded-masters.zh.md)

## Problem

Two authored page kinds had no lossless form. A colour plate — a fixed title band, still-life plate and colourway grid drawn by the packager — and a parameter card carrying five fixed value rows are locally composed artwork that the pipeline edits in exactly one region each, yet nothing proved the rest of the page survived composition. The lossless (`outputFormat: 'png'`) rule accepted only model slots carrying a fixed overlay, so a plate or card page could not be published losslessly at all.

Master references had the matching gap. `ctx.imageGeneration` accepts a closed set of aspect ratios, and each paid request asks for whichever ratio is nearest the page, so the image the vendor returns never matches the authored page exactly. A master sent at its native size therefore left the vendor to re-frame a page whose framing is the deliverable, without ever being told where the authored page sits inside its own request.

## Decision

`detail.tiledPages[id]` declares `artwork`, a bounded `area`, and `gapX`/`gapY` for a tiled slot. The declared artwork is the page: the colourway grid is laid into `area` at those gaps over the authored plate, its tiles are drawn on transparency so the plate shows through, and every colourway must fit the area — a layout that cannot hold all of them is rejected rather than truncated. Without a declared layout the legacy studio layout and its white canvas are unchanged.

`detail.parameterPage.artwork.layout` already carries the value column; `renderParameterPage` now takes the page's actual encoding, decodes the authored card, rejects a card whose decoded dimensions differ from the page, derives the five value rectangles from the authored layout, and rejects a layout whose row height cannot hold `fontSize + 4`. Parameter values remain deterministic text the pipeline draws; they are never sent to an image model.

`src/fixed-pixels.ts` owns the comparison that makes these pages verifiable. Declared editable rectangles must be positive integers inside the page. Every decoded sRGB-with-alpha pixel outside those rectangles must equal the authored artwork exactly, byte for byte. An overlay's opaque pixels must keep the original page's RGB and full alpha, so the hole a model page composites through is defined by transparency rather than by colour. Both the composition and `validateTemplateBundle` run these checks, and a lossless page is refused when its encoding is not PNG, when the declared artwork is unreadable or the wrong size, or when a declared editable region leaves the page.

A lossless template's legal page kinds are now explicit: a model slot needs its fixed overlay, a tiled slot needs `tiledPages`, and a parameters slot needs `parameterPage.artwork`; every lossless page needs `source-<id>.png` at page dimensions and PNG-encoded, and `mask-<id>.png` stays model-only. A `tiledPages` entry that does not name a tiled slot is rejected, and declared tiled artwork is decoded and required to match its slot's page. `master.padToAspectRatio: true` requires the master to be the size the page crops from — the photo region when one is declared, otherwise the slot page.

`runImagesBranch` renders authored local pages and their text before the first paid request of the branch. Invalid plate artwork, an unreadable or wrong-size card, or an overflowing parameter value therefore rejects the branch before it spends anything; the same pages are re-checked after composition, so a locally rendered page that moved a fixed pixel fails at run time as well. Composition re-asserts the region it was allowed to change before writing the page.

`master.padToAspectRatio: true` sends the master as a standard-ratio canvas. `masterReferenceFrame` centres the master page on the canvas that `nearestAspectRatio(width, height)` selects, with odd padding on the right or bottom, and reports the page's origin in pixels; the reference is padded with white in a lossless PNG intermediate, then encoded as JPEG by the existing vendor-reference path. The prompt gains a padded-canvas clause naming the canvas dimensions, the page origin and the requirement to keep every object and the white padding in place, and the framing clause then names the selected ratio instead of the page's own pixel ratio. The returned image is accepted when it differs from the canvas ratio by at most one pixel, resized to the canvas, and cropped back to the page, so only authored padding is removed. Product references and every page without the flag keep their previous treatment, and an omitted or false flag leaves the prompt byte-identical.

## Alternatives considered

**Let the vendor keep the authored page's framing instead of padding the master.** Rejected: the request already asks for the nearest supported ratio and the result is adjusted to the page, so the vendor re-frames an authored page either way. Padding puts the page origin into the reference image itself, which makes the inverse mapping exact instead of asking the model to reproduce geometry it was never given.

**Compare each composed page against its authored artwork as a whole.** Rejected: the colourway grid and the five value rows change by design, so a whole-page comparison rejects valid pages and cannot say what moved; the declared regions are what separate intended edits from damage.

**Compose authored artwork without declaring an editable region.** Rejected: without `area` and the value rectangles the renderer has no evidence that the title band, plate and card borders were left alone, and no rule a page can be validated against. The same omission is what let a wrong-size or off-page asset fail silently.

**Preflight authored pages inside the paid loop, after the generated pages.** Rejected: a changed plate pixel or an overflowing value would then surface only after paid requests were already spent. Rendering them first makes the failure free, and the post-composition re-check keeps the guarantee at run time.

**Describe the padded canvas without naming the page origin.** Rejected: the clause states the canvas dimensions, the origin in pixels and the untouched padding, so padding is a verifiable structure rather than a stylistic instruction, and the restore step has a defined rectangle to crop.

## Consequences

- A plate page and a parameter card are legal lossless pages. Their authored artwork is manifest-hashed like every other asset, so validation pays one decode per declared plate and card.
- Composition and validation share one decoded-pixel comparison, so a locally rendered page that moved fixed artwork or resized the page fails either before any paid request or at the end of the run; the preflight is what turns the common authoring mistake into a free failure.
- A declared plate replaces the generated distribution page's white canvas, so the grid inherits the plate's own background and only `area` is written.
- A padded master is larger than the page and costs one extra decode plus one resize and crop per paid page; the page a user receives is still the authored one, and only the padding the pipeline added is removed.
- The padded-canvas prompt clause is model-visible and is pinned by the tests below; a template that omits or disables the flag produces the previous prompt byte for byte.

## Testing

`packages/media/product-pipeline/tests/local-pages.spec.ts` covers the fixed-pixel comparison (accepted page, changed colour, changed alpha, wrong page size, off-page region, overlay size and colour), colourway fit and gap/area rejections, the five parameter rows, the preflight ordering that keeps the vendor uncalled, and the lossless validation rejections (missing artwork, unreadable or wrong-size artwork, non-PNG source, unverified asset). `packages/media/product-pipeline/tests/reference-frame.spec.ts` covers padding and restoration geometry, the one-pixel ratio tolerance, master and returned-image size rejection, and the prompt clause for an enabled flag alongside the byte-identical omitted and false cases. `validateTemplateBundle` runs over both suites' bundles, so a lossless template that cannot carry its declared artwork is rejected at load time, and the package's existing suites still pin the legacy scenes the flag leaves unchanged.
