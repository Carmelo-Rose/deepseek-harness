import {
  IMAGE2_ASPECT_RATIOS as MODE_IMAGE2_ASPECT_RATIOS,
  IMAGE2_DEFAULT_MODEL as MODE_IMAGE2_DEFAULT_MODEL,
  IMAGE2_EFFORT_MODELS as MODE_IMAGE2_EFFORT_MODELS,
  IMAGE2_HD_SIZES as MODE_IMAGE2_HD_SIZES,
  IMAGE2_MODEL_CAPABILITIES as MODE_IMAGE2_MODEL_CAPABILITIES,
  IMAGE2_ACTIVE_MODEL_CHOICES as MODE_IMAGE2_MODEL_CHOICES,
  IMAGE2_MODEL_DEFAULT_EFFORT as MODE_IMAGE2_MODEL_DEFAULT_EFFORT,
  IMAGE2_MODEL_EFFORT_TIERS as MODE_IMAGE2_MODEL_EFFORT_TIERS,
  IMAGE2_TEMPLATE_TITLE_MAX as MODE_IMAGE2_TEMPLATE_TITLE_MAX,
  IMAGE2_VARIANT_COUNTS as MODE_IMAGE2_VARIANT_COUNTS,
  withDefaultImage2Effort,
} from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2AspectRatio, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'

/** Aspect ratios accepted by Image2 UI controls. */
export const IMAGE2_ASPECT_RATIOS = MODE_IMAGE2_ASPECT_RATIOS

/** Variant counts accepted by Image2 UI controls. */
export const IMAGE2_VARIANT_COUNTS = MODE_IMAGE2_VARIANT_COUNTS

/**
 * Width:height pair behind every accepted ratio tag. `satisfies` holds it to
 * exactly {@link IMAGE2_ASPECT_RATIOS}, so a new ratio cannot ship without a
 * shape; the two shape consumers (the gallery's tile sizing and the composer
 * menu's proportional glyph) read it through {@link image2RatioShape}.
 */
const RATIO_SHAPES = {
  '1:1': [1, 1],
  '3:4': [3, 4],
  '9:16': [9, 16],
  '4:3': [4, 3],
  '16:9': [16, 9],
} as const satisfies Record<Image2AspectRatio, readonly [number, number]>

/** The shape a tag with no entry reads as. */
const SQUARE = [1, 1] as const

/**
 * Narrow one recorded ratio tag to the ones this build offers. Job events keep
 * the tag as plain text so a run recorded under a since-dropped ratio still
 * replays, so anything derived from one — a template saved off that run —
 * has to ask whether the tag is still a ratio this build can request.
 * @param ratio - the recorded tag.
 * @returns the tag, or undefined when this build no longer offers it.
 */
export function image2AspectRatioOf(ratio: string): Image2AspectRatio | undefined {
  return (IMAGE2_ASPECT_RATIOS as readonly string[]).includes(ratio)
    ? ratio as Image2AspectRatio
    : undefined
}

/**
 * Width:height pair for one ratio tag.
 * @param ratio - a tag from {@link IMAGE2_ASPECT_RATIOS}; an unknown tag (a run
 * recorded by a build that offered a ratio since dropped) reads as square.
 * @returns the pair as `[width, height]`.
 */
export function image2RatioShape(ratio: string): readonly [number, number] {
  return (RATIO_SHAPES as Readonly<Record<string, readonly [number, number]>>)[ratio] ?? SQUARE
}

/**
 * The model names the Image2 UI shows, in menu order. Vendor variant ids
 * never appear here: the Host resolves them from the model + quality pair.
 */
export const IMAGE2_MODEL_CHOICES = MODE_IMAGE2_MODEL_CHOICES

/** The high-definition sizes offered beside the standard option, in menu order. */
export const IMAGE2_HD_SIZES = MODE_IMAGE2_HD_SIZES

/** Models whose vendor route takes a user-chosen effort tier. */
export const IMAGE2_EFFORT_MODELS = MODE_IMAGE2_EFFORT_MODELS

/**
 * Per-model legal effort tiers for the ones in {@link IMAGE2_EFFORT_MODELS}, in
 * menu order; mirrors `IMAGE2_MODEL_EFFORT_TIERS` in image2-mode. Sunburst's
 * vendor route takes no `auto`; a model not listed here takes no tier at all
 * and shows no flyout.
 */
export const IMAGE2_MODEL_EFFORT_TIERS = MODE_IMAGE2_MODEL_EFFORT_TIERS

/**
 * The effort tier a model starts on when nothing carries across from the
 * previous selection — a product default, not a vendor requirement (the
 * vendor tolerates the field being absent). A model absent here starts with
 * no effort at all.
 */
export const IMAGE2_MODEL_DEFAULT_EFFORT = MODE_IMAGE2_MODEL_DEFAULT_EFFORT

/**
 * Complete a selection the UI built with the product default effort tier.
 * @param selection - the selection to complete.
 * @returns the same selection, or a frozen copy carrying the default tier.
 */
export function image2WithDefaultEffort(selection: Image2ModelSelection): Image2ModelSelection {
  return withDefaultImage2Effort(selection)
}

/**
 * Per-model quality tiers the Image2 UI shows. The quality menu and model
 * switch rules use this table, so an HD-only model never shows a standard row.
 */
export const IMAGE2_MODEL_CAPABILITIES = MODE_IMAGE2_MODEL_CAPABILITIES

/** The Image2 `conversation.input.left` entry id, and its composer focus token. */
export const IMAGE2_TOOL_ID = 'image2'

/** Composer shortcut that uploads one image and splits it into layers. */
export const IMAGE2_LAYERS_TOOL_ID = 'image2-layer-split'

/** The Image2 default: GPT Image 2.6 at standard (1K) quality. */
export const IMAGE2_DEFAULT_MODEL = MODE_IMAGE2_DEFAULT_MODEL

/** Trigger-source name owning `@subject` candidates and chips. */
export const IMAGE2_SUBJECT_SOURCE = 'image2-subject'

/** Longest accepted subject name, in UTF-16 code units. */
export const IMAGE2_SUBJECT_NAME_MAX = 40

/** Session history images offered by the subject creation panel, newest first. */
export const IMAGE2_SUBJECT_HISTORY_LIMIT = 12

/** Reference images one Image2 request may carry, subjects included; mirrors the kernel cap. */
export const IMAGE2_MAX_IMAGES = 6

/** Longest title a saved template may carry. */
export const IMAGE2_TEMPLATE_TITLE_MAX = MODE_IMAGE2_TEMPLATE_TITLE_MAX
