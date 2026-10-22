/** Pure report projections used by filters and evidence navigation. */
import type { ComplianceFinding, ComplianceProduct, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'

/** One finding retains its product when displayed in a batch. */
export interface FindingRow { readonly product: ComplianceProduct; readonly finding: ComplianceFinding }

/**
 * Apply all three filters to the same saved report, without reinspection.
 * @param report - authoritative saved results.
 * @param productId - selected product, or empty for all.
 * @param status - selected finding status, or empty for all.
 * @param ruleId - selected rule, or empty for all.
 * @returns visible findings in original product and rule order.
 */
export function filteredFindings(report: ComplianceReport, productId: string, status: string, ruleId: string): FindingRow[] {
  return report.products.flatMap(product => productId !== '' && product.id !== productId ? [] : product.findings
    .filter(finding => (status === '' || finding.status === status) && (ruleId === '' || finding.ruleId === ruleId))
    .map(finding => ({ product, finding })))
}

/**
 * Retain only ordinary public source links as clickable anchors.
 * @param input - captured product URL.
 * @returns normalized HTTP(S) destination, or absence.
 */
export function productUrl(input: string | undefined): string | undefined {
  if (input === undefined) return undefined
  try {
    const url = new URL(input)
    return ['https:', 'http:'].includes(url.protocol) && url.username === '' && url.password === '' ? url.href : undefined
  } catch (error) {
    // A malformed captured URL is displayed without a link.
    void error
    return undefined
  }
}
