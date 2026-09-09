# Agent Note: Add the gpt-image-2.5 family to Image2

Status: implemented

English | [中文](2026-09-09-image2-add-gpt-2-5-models.zh.md)

## Problem

After the September trim, Image2 shipped a clean two-by-two: two models (GPT Image 2, Nano Banana 2), each at standard or HD 4K, four routes, and a per-model surface that assumed every model was standard-capable with HD at 4K only. The product now wants three more models with heterogeneous quality tiers: `gpt-image-2.5` at standard only (a ~1K image like GPT Image 2's standard arm), and `gpt-image-2.5-flare` / `gpt-image-2.5-sunburst` at HD 2K/4K only (no standard arm). That reintroduces exactly the two shapes the trim removed: models with no standard tier, and HD sizes other than 4K.

## Decision

Image2 shows five models — GPT Image 2, GPT Image 2.5, GPT Image 2.5 Flare, GPT Image 2.5 Sunburst, Nano Banana 2 — where each model takes only the quality tiers its capability table exposes. `IMAGE2_MODEL_CAPABILITIES` in `packages/media/image2-mode/src/types.ts` keys per model a `supportsStandard` flag and an `hdSizes` set; the legal routes are the flat-fold of that table, and every validator derives from it:

| UI model | standard? | HD sizes | Vendor standard | Vendor HD |
|---|---|---|---|---|
| GPT Image 2 | yes | `4K` | `gpt-image-2` | `gpt-image-2-vip` (`4K`, sent as pixel dimensions) |
| GPT Image 2.5 | yes | — | `gpt-image-2.5` | — |
| GPT Image 2.5 Flare | no | `2K`, `4K` | — | `gpt-image-2.5-flare` (sent as pixel dimensions) |
| GPT Image 2.5 Sunburst | no | `2K`, `4K` | — | `gpt-image-2.5-sunburst` (sent as pixel dimensions) |
| Nano Banana 2 | yes | `4K` | `nano-banana-fast` | `nano-banana-2` |

`IMAGE2_MODEL_CHOICES` widens to five and `IMAGE2_HD_SIZES` widens to `['2K', '4K']`. `resolveImage2Model` looks the vendor model up in per-quality maps (`IMAGE2_STANDARD_VENDOR` / `IMAGE2_HD_VENDOR`) and fails loud on a quality a model cannot take — a cross-the-wire impossible by the time the resolver runs, so no fallback vendor. `isImage2ModelSelection` and the `image2_history` `modelSelectionSchema` each enumerate the routes from the capability table, so a `gpt-image-2.5`+HD pair or a Flare standard pair is rejected at the wire boundary and on a history row, not merely hidden in the UI.

`gpt-image-2.5-flare` / `-sunburst` are pixel-dimension models like `gpt-image-2-vip`: a live vendor call on 2026-09-09 showed they reject a ratio tag (`gpt-image-2.5-flare model does not support 3:4 parameter, please use pixel value input`). `packages/media/image-generation` adds both ids to `PIXEL_DIMENSION_MODELS`, so `vendorSizing` translates the requested ratio plus HD size into the `WIDTHxHEIGHT` string through the shared `PIXEL_DIMENSIONS` table and drops the `imageSize` body field. The vendor accepts the same 2K/4K pixel values the `gpt-image-2-vip` table already carries, so no new dimension table was needed.

The `image2_history` domain stays at version 2. Every version-2 row (GPT Image 2 or Nano Banana 2 at standard or HD 4K) is still legal under the widened per-model schema, so the value space grew as a superset and old media reopen unchanged instead of being rejected. The persisted UI mode key stays `dsh.image2.mode.v3` for the same reason. The `image2` checkpoint keeps its optional `imageSize`, now able to echo `2K` or `4K`.

## Alternatives considered

**Send flare/sunburst their HD size in the `imageSize` body field like `nano-banana-2`.** Tried first, on the guess that only `gpt-image-2-vip` needed the pixel-dimension encoding and the three new ids could take a ratio tag directly. A live vendor call proved otherwise — flare/sunburst reject a ratio tag and demand pixel input — so, per the escape hatch this note left itself, both ids moved into `vendorSizing` / `PIXEL_DIMENSION_MODELS` with no contract change.

**Keep the 2×2 surface and map the new tiers onto existing routes.** Rejected: there is no honest route for an HD-only 2K pair under a 4K-only `Image2HdSize`; the HD sizes had to widen to `'2K' | '4K'`.

## Consequences

The Image2 model surface is a five-model capability matrix, not a uniform grid. The switch rules clamp to a legal route (standard-only forces standard, HD-only forces the first size on selection, an unsupported HD size falls back to the model's default), the quality menu renders per-model rows, and the persisted surface is backward compatible. Session events stay structurally valid and `SESSION_FORMAT_VERSION` does not move; only the optional `imageSize` value space widened, so an old event still replays. The `generate_image` tool and product pipeline are untouched — both call the kernel with `gpt-image-2` and no size.

## Testing

`packages/media/image2-mode/tests/image2-mode.spec.ts` covers the nine legal routes, the rejected pairs (a standard-only model at HD, an HD-only model at standard, a size a model does not offer), and a 2K HD run that echoes `imageSize: '2K'`. `packages/client/ui-image2/tests/subjects.client.spec.ts` covers the cross-model clamps; `composer.client.spec.tsx` asserts the five-name model menu and per-model quality menus. `packages/media/image-generation/tests/image-generation.spec.ts` covers the flare/sunburst pixel-dimension encoding — the requested ratio plus HD size becomes a `WIDTHxHEIGHT` `aspectRatio` with no `imageSize` body field. A product-user-visible GUI change: the PR carries a GIF recorded from its real server and model flow per [record-browser-gif](../../../skills/record-browser-gif/SKILL.md).

## Related

- [Image2 subject references and model selection](../feature/2026-09-04-image2-subject-references-and-model-selection.md) — introduced the three-model / three-HD-size surface and the version-1 pre-release stance.
- [Trim Image2 to two models and 4K-only HD](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.md) — removed Nano Banana Pro and the 1K/2K sizes, and fixed the `gpt-image-2-vip` pixel encoding that this change keeps. Partially superseded: its clean 2×2 / 4K-only surface no longer holds, but the Pro removal and the `-vip` encoding stay authoritative.