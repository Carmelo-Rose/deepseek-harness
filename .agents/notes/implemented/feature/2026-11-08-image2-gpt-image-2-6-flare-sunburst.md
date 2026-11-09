# Agent Note: Add GPT Image 2.6 Flare and Sunburst to Image2

Status: implemented

English | [中文](2026-11-08-image2-gpt-image-2-6-flare-sunburst.zh.md)

## Problem

The MONO_IMAGE vendor added two models, `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst`, and Image2 had to offer them. The vendor document puts both in the group that takes 1K–4K pixel values in `aspectRatio` and rejects ratio tags, the same group as `gpt-image-2.5-sunburst`. Their `quality` field takes `auto`, `low`, `medium` and `high`, with no `xhigh` or `max`. The existing session-event model fields could not hold either id.

## Decision

Both ids are Image2 models after GPT Image 2.6, HD-only, with sizes `2K` and `4K`. Choosing either model starts at `2K`, the first size in its capability list. A request that names `1K` fails `isImage2ModelSelection` and `generate` throws `image2: model must be a supported model/quality pair`, the same refusal Sunburst gives for `1K`. `resolveImage2Model` sends the vendor id of the same name with the chosen `imageSize`. The kernel treats both as pixel-dimension models, so it turns the ratio tag plus size into a `WIDTHxHEIGHT` string and sends no `imageSize`, as it already does for Sunburst. The kernel pixel table still contains a `1K` row for these ids; Image2 does not send it.

Both appear in `IMAGE2_EFFORT_MODELS`. Their tier list is `auto`, `low`, `medium`, `high`. `auto` is legal here, so neither model gets a product default tier. They are not in the transparent-background vendor set: the vendor document names no model list for `background`.

Selections of these two ids are written to a new optional field, `modelV5`, on the job events and on a slot that overrode the job model. `model`, `modelV2`, `modelV3` and `modelV4` keep their literal sets. `SESSION_FORMAT_VERSION` is unchanged and `image2_history` stays at version 3, widened in place by the capability table. Readers take `modelV5` first.

The reference models for these two primaries are the same as for GPT Image 2.6: each omits `gpt-image-2.6` (its family's reference id) and keeps `gpt-image-2.5`. Neither is a reference id.

The quality menu for these two models lists HD 2K and 4K. GPT Image 2.6 keeps calling its single 1K tier standard, so the label function still takes the model.

## Alternatives considered

**Widen `modelV4` to hold the new ids.** Rejected. `modelV4` is the single literal `gpt-image-2.6`, and changing an existing property's type needs a compatibility review. A new optional field is the established same-version change and matches `modelV2`, `modelV3` and `modelV4`.

**Send `outputFormat: gif`.** The vendor document says both models can return GIF. Rejected for now, for the reason recorded in the GPT Image 2.6 note: the kernel already stores whatever `image/gif` the vendor returns, and a request-level format needs the kernel body, the history row, the session event and a control. It can be added later without changing these model ids.

**Have the Host reject `xhigh` and `max` for these models.** Rejected. The wire stays permissive on optional axes and the menu is what limits tiers, as it does for Sunburst.

**Add `1K` to the standard tier label for every HD-only model.** Rejected. 1K is the only size of GPT Image 2.6 and reads as its standard tier. These two models do not list 1K.

## Consequences

`image2.model` gains two values. An account whose policy lists `image2.model` or `image2.hdSize` sees neither new model until the operator adds the model and a size these models can take (`2K` or `4K`). An account that lists only `1K` cannot run them. GPT Image 2.6 still requires `1K`. The shared `image2.hdSize` catalog stays `1K`, `2K`, `4K`. The Console catalog must carry the same ordered values and must ship with or after a runtime that has them: a role overlay that names a value the live runtime lacks stops the Image2 entitlements from loading.

Older readers ignore `modelV5`; a job on one of these models then shows no model label there but keeps its prompt and results. Rolling back to an older build moves history rows that name the new models aside.

The two ids reach the kernel list on the vendor document's word, not a live probe. The vendor document now also lists `auto` for `gpt-image-2.5-sunburst`, which the tier table still omits; this note does not change that model.

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` checks the kernel pixel rows, which still include 1K. `packages/media/image2-mode/tests/image2-mode.spec.ts` maps the 2K and 4K routes, refuses 1K before a vendor request, refuses standard quality and `3K`, and keeps GPT Image 2.6 on 1K. `packages/media/image2-mode/tests/entitlements.spec.ts` refuses 1K even when that size is entitled and defaults an omitted selection to 2K. The ui-image2 specs cover the 2K default, the quality menu without 1K, and GPT Image 2.6 still offering 1K.

## Related

- [Add GPT Image 2.6 to Image2](2026-11-06-image2-gpt-image-2-6.md) — the single-1K route and the shared HD size list this note builds on; its choice not to send a GIF format still holds.
- [Add the gpt-image-2.5 family to Image2](2026-09-09-image2-add-gpt-2-5-models.md) — the per-model capability table and the Sunburst route these models copy.
- [Image2 catalog drops Flare and Nano Banana 2](2026-09-16-image2-model-catalog-trim.md) — that note removed `gpt-image-2.5-flare`; the 2.6 Flare id is a different model.
