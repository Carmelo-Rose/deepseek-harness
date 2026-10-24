/** Section coverage for full listings and submitted material. */
import type { ComplianceProduct } from './types.ts'

/**
 * Count unavailable listing sections, or only declared sections for unclassified uploads.
 * @param product - Retained source, material classification, and section availability.
 * @returns Sections whose absence prevents a complete judgment within the submitted scope.
 */
export function uncheckedSectionCount(product: Pick<ComplianceProduct, 'sourceUrl' | 'assets' | 'coverage'>): number {
  const parts = product.sourceUrl === undefined && product.assets.some(asset => asset.part === 'unclassified')
    ? [...new Set(product.coverage.map(section => section.part))]
    : ['title', 'main', 'sku', 'detail'] as const
  return parts.filter((part) => {
    const sections = product.coverage.filter(section => section.part === part)
    return sections.length !== 1 || sections[0]?.status !== 'complete'
  }).length
}
