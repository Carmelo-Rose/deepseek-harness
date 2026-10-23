/** Ordinary user-message text filled by the product compliance intake. */

/** Prefix recorded when the operator sends a prepared inspection request. */
export const COMPLIANCE_USER_PROMPT_PREFIX = '请检测以下商品是否违规：'

/**
 * Build an editable inspection request with one product link per line.
 * @param urls - operator-selected product links in their original order.
 * @returns the ordinary user message awaiting an explicit send.
 */
export function complianceUserMessage(urls: readonly string[]): string {
  return `${COMPLIANCE_USER_PROMPT_PREFIX}\n${urls.join('\n')}`
}
