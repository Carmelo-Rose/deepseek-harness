# Agent Note: Add GPT Image 2.6 to Image2

Status: implemented

English | [中文](2026-11-06-image2-gpt-image-2-6.zh.md)

## Problem

Image2 needs a selectable `gpt-image-2.6` route that can run at 1K and can keep a GIF the vendor returns. The MONO_IMAGE generate body in this repository has no output-format field, and no live call has confirmed a pixel-dimension or effort contract for this id.

## Decision

`gpt-image-2.6` is an Image2 model choice after Sunburst. It is HD-only, and its only HD size is `1K`. `resolveImage2Model` sends vendor model `gpt-image-2.6` with `imageSize: '1K'` and the aspect-ratio tag. It is not in `PIXEL_DIMENSION_MODELS`, `IMAGE2_EFFORT_MODELS`, or the transparent-background vendor set.

`IMAGE2_HD_SIZES` is `['1K', '2K', '4K']`. That list is shared by the `image2.hdSize` entitlement and by snapshot `imageSize`. Other models' `hdSizes` arrays stay as they were, so their quality menus and history rows still reject `1K`. An account whose policy lists only `2K` and `4K` does not receive `1K` until the policy adds it. An absent policy still means the full list.

A GPT Image 2.6 selection is stored in optional `modelV4`. `model`, `modelV2`, and `modelV3` keep their previous model ids. `SESSION_FORMAT_VERSION` stays put. The `image2_history` domain stays at version 3; the row schema grows in place from the capability table.

`image/gif` remains a result media type the kernel already accepts for every model. Image2 does not send `output_format`, `frame_count`, or `frame_duration_ms`.

Reference calls for this primary keep GPT Image 2, GPT Image 2.5, Nano Banana Fast, Nano Banana 2 Lite, and Nano Banana 2.1; only the primary itself is omitted.

## Alternatives considered

**Send an OpenAI-style `output_format: gif` body.** Rejected. The MONO_IMAGE body in this repository is `model`, `prompt`, `images`, `aspectRatio`, optional `imageSize`, `quality`, `background`, and `replyType`. Those GIF fields are not part of that body.

**Treat 1K as the implicit standard tier and omit `imageSize`.** Rejected. Standard quality already means "send no size". The requested 1K route is the existing HD size list, which the kernel already accepts as `1K`.

**Add `1K` to every model's `hdSizes`.** Rejected. Only `gpt-image-2.6` is confirmed to take 1K. The shared size list still has to include `1K`, because entitlements and snapshot `imageSize` use that one list.

**Encode 1K as pixel dimensions.** Rejected. Pixel-dimension encoding is recorded for `gpt-image-2-vip`, flare, and sunburst. This id has no such record.

## Consequences

The entitlement catalog's `image2.hdSize` values are `1K`, `2K`, and `4K`. Operators can grant `1K` without granting it as a menu row on the older models. A GIF comes back only when the vendor response is `image/gif`; the composer has no format control. Older readers ignore `modelV4` and still render jobs whose selection stayed on `model`, `modelV2`, or `modelV3`.

## Testing

`packages/media/image2-mode/tests/image2-mode.spec.ts` maps the 1K route, rejects 1K on the other models, and checks that a 1K run sends the ratio tag plus `imageSize` with no format field, stores `image/gif`, and writes `modelV4`. `packages/media/image2-mode/tests/entitlements.spec.ts` admits the route only when both the model and `1K` are allowed.

## Related

- [Add the gpt-image-2.5 family to Image2](2026-09-09-image2-add-gpt-2-5-models.md) — the per-model capability table and the shared HD size list this route extends.
- [Image2 catalog excludes Flare and Nano Banana 2](2026-09-16-image2-model-catalog-trim.md) — the catalog still excludes those ids; this note adds one model beside them.
