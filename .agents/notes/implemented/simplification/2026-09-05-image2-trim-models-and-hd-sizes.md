# Agent Note: Trim Image2 to two models and 4K-only HD

Status: implemented

English | [中文](2026-09-05-image2-trim-models-and-hd-sizes.zh.md)

## Problem

The Image2 composer shipped three model names (GPT Image 2, Nano Banana 2, Nano Banana Pro) and a quality control offering standard plus three HD sizes (1K, 2K, 4K). Nano Banana Pro was a third family nobody had asked to keep, and 1K/2K were resolutions the product did not want to expose beside a plain "HD" choice. The extra arms cost real complexity: an HD-only model that every consumer had to remember could not take a standard pair, a `image2SupportsStandard` predicate and a Pro-promotion branch in the switch rules, and nine legal model routes to keep aligned across the type, the storage schema, the Remote check, and the UI.

The trim also exposed a latent defect. The kernel sent `gpt-image-2-vip` an `aspectRatio` ratio tag plus an `imageSize` field, but the vendor's `gpt-image-2-vip` model rejects ratio tags and has no `imageSize` — it takes a `WIDTHxHEIGHT` pixel string. So the one HD route that would survive the trim for GPT Image 2 was mis-encoded.

## Decision

Image2 shows two models — GPT Image 2 and Nano Banana 2 — and a quality control with exactly two entries: standard, and HD 4K. Four legal routes remain: each model at standard or at HD 4K.

`packages/media/image2-mode/src/types.ts` drops `nano-banana-pro` from `IMAGE2_MODEL_CHOICES`, narrows `IMAGE2_HD_SIZES` to `['4K']`, and deletes `Image2StandardCapableModel` (every remaining model is standard-capable, so the union's standard arm is plain `Image2ModelChoice`). `resolveImage2Model` keeps the same shape:

| UI model | Quality | Vendor `model` | `imageSize` on the value |
|---|---|---|---|
| GPT Image 2 | standard | `gpt-image-2` | omitted |
| GPT Image 2 | HD 4K | `gpt-image-2-vip` | `4K` |
| Nano Banana 2 | standard | `nano-banana-fast` | omitted |
| Nano Banana 2 | HD 4K | `nano-banana-2` | `4K` |

The HD arm still carries `size`, even though `4K` is the only value, so a history row and a `image2/job-*` event record the resolution the run used. `isImage2ModelSelection` and the `image2_history` `modelSelectionSchema` narrow to the same four routes; the storage domain moves to version 2 with no `compatibleVersions`, so a version-1 medium — or any row holding a Nano Banana Pro or 1K/2K selection — is rejected on open rather than migrated. This is the same pre-release stance the [subject/model-selection change](../feature/2026-09-04-image2-subject-references-and-model-selection.md) took to version 1.

`packages/client/ui-image2` follows: `IMAGE2_MODEL_CHOICES` and `IMAGE2_HD_SIZES` shrink, `models.ts` loses `image2SupportsStandard` and the `DEFAULT_HD_SIZE` promotion (switching models now just carries the quality across), the `model.nano-banana-pro` locale key is gone, and the quality menu always shows the standard row. The persisted mode store key moves `dsh.image2.mode.v2` → `v3`: a v2 blob may hold `model: nano-banana-pro` or `size: 1K | 2K`, which the chip can no longer render, and the engine rehydrates whole-value with no merge, so the key is retired rather than patched. A viewer who had picked either resets to the default, GPT Image 2 standard.

### The `gpt-image-2-vip` vendor encoding

`packages/media/image-generation` owns the vendor HTTP shape, so the pixel-dimension translation lives there, not in `image2-mode`. `vendorSizing(model, aspectRatio, imageSize)` returns the body's `aspectRatio` and `imageSize` fields: for every model except `gpt-image-2-vip` it passes the ratio tag and `imageSize` through unchanged; for `gpt-image-2-vip` it looks the ratio tag plus size up in `PIXEL_DIMENSIONS` (the vendor's published `gpt-image-2-vip` reference table for the five ratios the kernel accepts) and sends that `WIDTHxHEIGHT` string with no `imageSize`. `validateRequest` rejects `gpt-image-2-vip` without an `imageSize` before any fetch. The terminal snapshot still echoes the requested `imageSize` (`4K`) for the UI and history; only the wire body differs.

`ImageGenerationRequest`, the kernel's `IMAGE_SIZES` (`1K` / `2K` / `4K`), and the `imageSize` field are unchanged — the kernel is a shared vendor face and still accepts every size the vendor does; Image2 is simply the only consumer, and it now only asks for `4K`.

## Alternatives considered

**Keep Nano Banana Pro, just hide 1K/2K.** Rejected: Pro was an unowned third family, and the point of the trim was to make the menu a two-model, two-quality grid. Keeping Pro would keep the HD-only special case (`image2SupportsStandard`, the promotion branch, the missing standard arm) that this change deletes.

**Make GPT Image 2 "标准" call `gpt-image-2-vip` at 1K.** Rejected: the vendor's `gpt-image-2` model already produces a ~1K image and needs no size knob, so "标准" → `gpt-image-2` is the honest mapping. Routing standard through the vip model would send a paid higher-tier call for what the user asked to be the baseline. The user confirmed this after checking the vendor documentation.

**Collapse the HD arm to `{ quality: 'hd' }` with no `size`.** Rejected: it would ripple into `Image2JobSnapshot.imageSize`, the kernel, the session events, and the history schema for no gain, and it would erase the resolution a row ran at from the record. Keeping a single-value `size` is a smaller change and keeps every durable shape intact.

**Put the `gpt-image-2-vip` pixel-dimension table in `image2-mode`.** Rejected: `resolveImage2Model` does not see the request's `aspectRatio`, and the vendor's per-model body rules (which model wants a ratio tag, which wants pixels, which takes `imageSize`) are exactly what the `image-generation` kernel exists to own. Spreading the encoding across two packages would be the seam violation the kernel is meant to prevent.

**Migrate old history rows instead of rejecting them.** Rejected: it would mean inventing a mapping from `nano-banana-pro` and 1K/2K onto the surviving routes for pre-release data nobody depends on. Version 1 already rejected version 0 for the same reason.

## Consequences

The Image2 model surface is a clean two-by-two: two models, standard or HD 4K, four routes. `image2SupportsStandard`, `Image2StandardCapableModel`, and the Pro-promotion branch are gone, and the switch rules are two one-line functions.

Existing `image2_history` media are rejected on open until removed — accepted under the pre-release stance, and the reason the domain version moved. Persisted UI mode settings from before this change reset to the default on next load. Released session JSONL is unaffected: `image2/job-*` events are read as typed data with no re-validation, so an old event that recorded `nano-banana-pro` or a 1K/2K size still replays; `SESSION_FORMAT_VERSION` does not move, because only an optional field's value space narrowed and no structural format changed.

The `gpt-image-2-vip` HD route now sends a request the vendor accepts. The model-facing `generate_image` tool and the product pipeline are untouched: both call the kernel with `gpt-image-2` and no `imageSize`, so `vendorSizing` is a pass-through for them.

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` covers the `gpt-image-2-vip` pixel-dimension body (`9:16` + `4K` → `aspectRatio: '2160x3840'`, no `imageSize`), the snapshot still echoing `4K`, and the reject-before-fetch when `gpt-image-2-vip` carries no `imageSize`. `packages/media/image2-mode/tests/image2-mode.spec.ts` covers the four routes, the rejected pairs (Nano Banana Pro, a 1K HD size, a sized standard arm), and the history-row schema. `packages/client/ui-image2/tests/subjects.client.spec.ts` covers the two switch functions; `composer.client.spec.tsx` asserts the model menu shows two names and the quality menu shows exactly standard and HD 4K.

A product-user-visible GUI change: the PR must carry a GIF recorded from its real server and model flow per [record-browser-gif](../../../skills/record-browser-gif/SKILL.md).

## Related

- [Image2 subject references and model selection](../feature/2026-09-04-image2-subject-references-and-model-selection.md) — introduced the three-model / three-HD-size surface this trims, and the version-1 pre-release stance this reuses.
- [Add the gpt-image-2.5 family to Image2](../feature/2026-09-09-image2-add-gpt-2-5-models.md) — partially supersedes the clean two-by-two / 4K-only surface here by widening to five models with per-model quality tiers, while keeping the Pro removal and this `-vip` pixel encoding.
