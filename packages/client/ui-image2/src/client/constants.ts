import type {
  Image2AspectRatio, Image2HdSize, Image2ModelChoice, Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'

/** Aspect ratios accepted by Image2 UI controls; mirrors `IMAGE2_ASPECT_RATIOS` in image2-mode. */
export const IMAGE2_ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const satisfies readonly Image2AspectRatio[]

/** Variant counts accepted by Image2 UI controls; mirrors `IMAGE2_VARIANT_COUNTS` in image2-mode. */
export const IMAGE2_VARIANT_COUNTS = [1, 2, 4, 6] as const satisfies readonly Image2VariantCount[]

/**
 * The three model names the Image2 UI shows, in menu order. Vendor variant
 * ids (`-vip`, `-fast`) never appear here: the Host resolves them from the
 * model + quality pair.
 */
export const IMAGE2_MODEL_CHOICES = ['gpt-image-2', 'nano-banana-2', 'nano-banana-pro'] as const satisfies readonly Image2ModelChoice[]

/** High-definition sizes offered beside the standard option, in menu order. */
export const IMAGE2_HD_SIZES = ['1K', '2K', '4K'] as const satisfies readonly Image2HdSize[]

/** The Image2 `conversation.input.left` entry id, and its composer focus token. */
export const IMAGE2_TOOL_ID = 'image2'

/** The Image2 default: GPT Image 2 at standard quality; mirrors `IMAGE2_DEFAULT_MODEL` in image2-mode. */
export const IMAGE2_DEFAULT_MODEL: Image2ModelSelection = Object.freeze({
  model: 'gpt-image-2',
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
