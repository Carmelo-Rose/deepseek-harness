# Agent Note: Image2 effort flyout per model and 8-way variants

Status: implemented

English | [中文](2026-09-11-image2-effort-flyout-and-variants-8.zh.md)

## Problem

The vendor routes behind the five Image2 models accept disjoint effort realities: plain `gpt-image-2` / `gpt-image-2.5` only ever take `auto` (nothing to choose), `gpt-image-2-vip` (HD `gpt-image-2`) takes only `quality: 'medium'`, and only `gpt-image-2.5-flare` / `gpt-image-2.5-sunburst` take an explicit tier — flare takes `low`/`medium`/`high`, sunburst additionally takes `xhigh`/`max`, neither takes `auto`. The composer exposes one standalone Detail segment offering the full tier list for the whole 2.5 family, and the kernel plus the UI cap parallel variants at 6 while the vendor route accepts 8.

## Decision

`IMAGE2_VARIANT_COUNTS` (kernel, image2-mode, and the UI mirror), the `image2_history` variants schema, the `generate_image` description and parameter enum, and the tool catalog all admit `1/2/4/6/8`; `resolveVariants` carries the `case 8` arm and an execute test pins the 8-image fan-out.

`IMAGE2_EFFORT_MODELS` covers only `gpt-image-2.5-flare` / `gpt-image-2.5-sunburst`. The new `IMAGE2_MODEL_EFFORT_TIERS` in `packages/media/image2-mode/src/types.ts` (mirrored for the UI in `packages/client/ui-image2/src/client/constants.ts`) maps every model to its legal tiers, empty for the rest; `IMAGE2_MODEL_DEFAULT_EFFORT` records the product defaults a switch lands on when nothing carries across (`medium` for Flare, `high` for Sunburst — defaults, not vendor requirements). `resolveImage2Model` forces `quality: 'medium'` for the vip route when the selection names none, and the UI `axesFor` carries `effort` across a model switch only while the target tier list still takes it, otherwise falling back to the target default, so a tiered model never shows an empty effort.

The composer exposes no standalone effort control: a model row with tiers of its own opens an effort flyout on hover/focus, while a plain click still selects the model outright. `Menu` grows `selectableWithSubmenu` for rows that are themselves a legal choice — the submenu keeps opening on hover/focus independently — submenu leaves render the menu selection state, and `selectedIds` matches submenu leaf ids so a model row and its live tier check together. The ratio menu drops the generic mark for `RatioGlyph`, one shape per tag drawn from `image2RatioShape`: the same table the gallery `tileSize` reads, held to exactly `IMAGE2_ASPECT_RATIOS` by `satisfies` so a new ratio cannot ship without a shape. The transparent-background template sits second with a dedicated thumbnail.

## Alternatives considered

**Keep the standalone Detail segment with the full tier list.** Rejected: it offers `auto` and tiers the selected vendor route rejects, presenting a choice the wire cannot honor.

**Keep effort selection Host-side only, with no UI choice.** Rejected: the explicit tier is a user-visible quality lever for flare/sunburst, and hiding it strands the product defaults with no way to move.

**Cap variants at 6.** Rejected: the vendor route accepts 8 parallel slots and the kernel already fans slots out generically; the cap is UI-side caution, not a vendor limit.

**Keep the transparent template last on the reused product thumbnail.** Rejected: the VIP transparent route is a first-class product path and earns its own chrome and an earlier slot once the asset exists.

## Consequences

Effort is a per-model property from vendor route to menu: Host defaults (vip `medium`, tiered-model defaults) keep every route legal with no user action, and the UI never offers a tier a route rejects. The history value space widens as a superset (old rows still validate) and `SESSION_FORMAT_VERSION` does not move — no session event shape changes. The model-visible `generate_image` description and enum change, so the tool catalog and the ACP tool-schema fixture regenerate with it.

## Testing

`packages/media/image2-mode/tests/image2-mode.spec.ts` pins the vip `medium` default in the route table; `packages/media/tool-generate-image/tests/tool-generate-image.spec.ts` pins the variants enum and the 8-image fan-out; `packages/client/ui-image2/tests/subjects.client.spec.ts` pins carry-across, per-model defaults, and transparent-background retention; `packages/client/ui-image2/tests/composer.client.spec.tsx` pins the model-nested flyout, the `selectedIds` checks, and the three `RatioGlyph` cases; `packages/client/ui-primitives/tests/atoms.client.spec.tsx` pins the `selectableWithSubmenu` click/hover split. `pnpm run test:gui` (390 files) and the owning-package typechecks cover the shared `Menu` change across its consumers.

## Related

- [Generate Image and the Image2 mode](../feature/2026-08-21-generate-image-and-image2-mode.md) — owns the original variant contract; its Problem line reads 1/2/4/6/8 after the in-place update in this change.
- [Add the gpt-image-2.5 family to Image2](../feature/2026-09-09-image2-add-gpt-2-5-models.md) — owns the five-model route table this change keeps; effort is per-model rather than family-wide.
- [Restore unified ModeChip in composer tool row](../feature/2026-09-10-image2-unified-modechip-restore.md) — owns the chip this change nests effort into.
