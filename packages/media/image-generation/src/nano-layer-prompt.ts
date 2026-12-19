/**
 * Vendor prompts for Nano Banana 3 layer decomposition.
 * @module @deepseek-ai/dsh-image-generation/src/nano-layer-prompt
 */

/**
 * Full vendor prompt used by splits recorded before instruction wrapping.
 * Retries of those tasks send this string unchanged.
 */
export const LEGACY_NANO_LAYER_PROMPT = 'Decompose this image into three to five separate full-canvas PNG raster layers. Return one opaque inpainted background first. '
  + 'Then return the prominent foreground subjects, graphic text and decorations as separate transparent layers '
  + 'in back-to-front order. Keep related small elements together. Preserve text, position and scale. '
  + 'Return each layer as its own PNG. Do not return a collage or composite preview.'

/**
 * Output rules appended after a caller instruction. These stay off the composer.
 */
export const NANO_LAYER_OUTPUT_CONSTRAINTS = 'Return each layer as its own full-canvas PNG aligned to the original image. '
  + 'Return one opaque inpainted background first, then transparent foreground layers in back-to-front order. '
  + 'Do not return a collage or composite preview.'

/**
 * Combine a caller instruction with the fixed layer output rules.
 * @param instruction - what to extract; must contain non-whitespace.
 * @returns the vendor prompt.
 */
export function composeNanoLayerPrompt(instruction: string): string {
  const text = instruction.trim()
  if (text === '') throw /* plain-error: composeNanoLayerPrompt throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图层拆分说明不能为空')
  return `${text}\n\n${NANO_LAYER_OUTPUT_CONSTRAINTS}`
}
