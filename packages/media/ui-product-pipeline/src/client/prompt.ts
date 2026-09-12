/**
 * Stable user-message template produced by the product-pipeline chip picker.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/prompt
 */

/** Prefix for the ordinary user message submitted after folder selection. */
export const PRODUCT_SET_USER_PROMPT_PREFIX = '请制作商品套图：'

/**
 * Build the user message submitted when a candidate folder is chosen.
 * @param relativePath - product folder relative to `sourceRoot`.
 * @param selection - localized range and optional template selection.
 * @returns the full user message text.
 */
export function productSetUserMessage(relativePath: string, selection?: string): string {
  return `${PRODUCT_SET_USER_PROMPT_PREFIX}${relativePath}${selection === undefined ? '' : `\n${selection}`}`
}
