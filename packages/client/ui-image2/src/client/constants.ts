import type { Image2AspectRatio, Image2VariantCount } from '@deepseek-ai/dsh-image2-mode/types'

/** Aspect ratios accepted by Image2 UI controls; mirrors `IMAGE2_ASPECT_RATIOS` in image2-mode. */
export const IMAGE2_ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const satisfies readonly Image2AspectRatio[]

/** Variant counts accepted by Image2 UI controls; mirrors `IMAGE2_VARIANT_COUNTS` in image2-mode. */
export const IMAGE2_VARIANT_COUNTS = [1, 2, 4, 6] as const satisfies readonly Image2VariantCount[]

/** The Image2 `conversation.input.left` entry id, and its composer focus token. */
export const IMAGE2_TOOL_ID = 'image2'
