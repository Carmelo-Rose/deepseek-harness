import type {
  Image2AspectRatio, Image2Effort, Image2HdSize, Image2ModelCapability, Image2ModelChoice,
  Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'

/** Aspect ratios accepted by Image2 UI controls; mirrors `IMAGE2_ASPECT_RATIOS` in image2-mode. */
export const IMAGE2_ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const satisfies readonly Image2AspectRatio[]

/** Variant counts accepted by Image2 UI controls; mirrors `IMAGE2_VARIANT_COUNTS` in image2-mode. */
export const IMAGE2_VARIANT_COUNTS = [1, 2, 4, 6, 8] as const satisfies readonly Image2VariantCount[]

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
 * The two model names the Image2 UI shows, in menu order. Vendor variant ids
 * never appear here: the Host resolves them from the model + quality pair.
 */
export const IMAGE2_MODEL_CHOICES = [
  'gpt-image-2.5', 'gpt-image-2.5-sunburst',
] as const satisfies readonly Image2ModelChoice[]

/** The high-definition sizes offered beside the standard option, in menu order. */
export const IMAGE2_HD_SIZES = ['2K', '4K'] as const satisfies readonly Image2HdSize[]

/**
 * Models whose vendor route takes a user-chosen effort tier; mirrors
 * `IMAGE2_EFFORT_MODELS` in image2-mode. Plain `gpt-image-2.5` takes no effort
 * menu.
 */
export const IMAGE2_EFFORT_MODELS = [
  'gpt-image-2.5-sunburst',
] as const satisfies readonly Image2ModelChoice[]

/**
 * Per-model legal effort tiers for the ones in {@link IMAGE2_EFFORT_MODELS}, in
 * menu order; mirrors `IMAGE2_MODEL_EFFORT_TIERS` in image2-mode. Sunburst's
 * vendor route takes no `auto`; a model not listed here takes no tier at all
 * and shows no flyout.
 */
export const IMAGE2_MODEL_EFFORT_TIERS: Readonly<Record<Image2ModelChoice, readonly Image2Effort[]>> = {
  'gpt-image-2.5': [],
  'gpt-image-2.5-sunburst': ['low', 'medium', 'high', 'xhigh', 'max'],
}

/**
 * The effort tier a model starts on when nothing carries across from the
 * previous selection — a product default, not a vendor requirement (the
 * vendor tolerates the field being absent). A model absent here starts with
 * no effort at all.
 */
export const IMAGE2_MODEL_DEFAULT_EFFORT: Readonly<Partial<Record<Image2ModelChoice, Image2Effort>>> = {
  'gpt-image-2.5-sunburst': 'high',
}

/**
 * Complete a selection the UI built with the product default effort tier, the
 * mirror of `withDefaultImage2Effort` in image2-mode. Every path that
 * materializes a selection rather than carrying the live one — the entitlement
 * fallback, a template's forced route — runs through here, so a sunburst
 * selection is never left without the tier its flyout shows.
 * @param selection - the selection to complete.
 * @returns the same selection, or a frozen copy carrying the default tier.
 */
export function image2WithDefaultEffort(selection: Image2ModelSelection): Image2ModelSelection {
  if (selection.effort !== undefined) return selection
  const effort = IMAGE2_MODEL_DEFAULT_EFFORT[selection.model]
  return effort === undefined ? selection : Object.freeze({ ...selection, effort })
}

/**
 * Per-model quality tiers the Image2 UI shows; mirrors `IMAGE2_MODEL_CAPABILITIES`
 * in image2-mode. The quality menu and the model-switch rules read from this,
 * so an HD-only model never shows a standard row and vice versa.
 */
export const IMAGE2_MODEL_CAPABILITIES: Readonly<Record<Image2ModelChoice, Image2ModelCapability>> = {
  'gpt-image-2.5': { supportsStandard: true, hdSizes: [] },
  'gpt-image-2.5-sunburst': { supportsStandard: false, hdSizes: ['2K', '4K'] },
}

/** The Image2 `conversation.input.left` entry id, and its composer focus token. */
export const IMAGE2_TOOL_ID = 'image2'

/** The Image2 default: GPT Image 2.5 at standard quality; mirrors `IMAGE2_DEFAULT_MODEL` in image2-mode. */
export const IMAGE2_DEFAULT_MODEL: Image2ModelSelection = Object.freeze({
  model: 'gpt-image-2.5',
  quality: 'standard',
})

/** Trigger-source name owning `@subject` candidates and chips. */
export const IMAGE2_SUBJECT_SOURCE = 'image2-subject'

/** Longest accepted subject name, in UTF-16 code units. */
export const IMAGE2_SUBJECT_NAME_MAX = 40

/** Session history images offered by the subject creation panel, newest first. */
export const IMAGE2_SUBJECT_HISTORY_LIMIT = 12

/** Reference images one Image2 request may carry, subjects included; mirrors the kernel cap. */
export const IMAGE2_MAX_IMAGES = 6

/** Longest title a saved template may carry; mirrors `IMAGE2_TEMPLATE_TITLE_MAX` in image2-mode. */
export const IMAGE2_TEMPLATE_TITLE_MAX = 40
