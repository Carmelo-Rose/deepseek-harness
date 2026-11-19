/** Section coverage for full listings and submitted material. */
import type { ComplianceCoverage, ComplianceProduct } from './types.ts'

const PARTS = ['title', 'main', 'sku', 'detail'] as const

/**
 * Select all listing sections, or the submitted and previously recorded sections for local material.
 * @param product - Retained source, material classification, and section availability.
 * @returns Sections whose coverage must be known, retaining historical sections even without a matching asset.
 */
export function coverageParts(product: Pick<ComplianceProduct, 'sourceUrl' | 'assets' | 'coverage'>): readonly ComplianceCoverage['part'][] {
  return product.sourceUrl !== undefined ? PARTS : PARTS.filter(part =>
    product.assets.some(asset => asset.part === part) || product.coverage.some(section => section.part === part))
}

/**
 * Count unavailable sections within the product's submitted or retained inspection scope.
 * @param product - Retained source, material classification, and section availability.
 * @returns Sections whose absence prevents a complete judgment within the submitted scope.
 */
export function uncheckedSectionCount(product: Pick<ComplianceProduct, 'sourceUrl' | 'assets' | 'coverage'>): number {
  return coverageParts(product).filter((part) => {
    const sections = product.coverage.filter(section => section.part === part)
    return sections.length !== 1 || sections[0]?.status !== 'complete'
  }).length
}

/**
 * Count material whose readability or image recognition was not retained.
 * @param product - Submitted assets and their saved recognition records.
 * @returns The unavailable asset count, or one when no material was retained at all.
 */
export function uncheckedMaterialCount(product: Pick<ComplianceProduct, 'assets' | 'recognition'>): number {
  if (product.assets.length === 0) return 1
  const recognized = new Set((product.recognition ?? []).map(result => result.assetId))
  return product.assets.filter(asset => asset.kind === 'unsupported' || asset.unavailableReason !== undefined
    || asset.kind === 'image' && (asset.file === undefined || asset.width === undefined || asset.height === undefined || !recognized.has(asset.id))
    || asset.kind === 'text' && !(asset.texts?.some(text => text.text.trim() !== '') ?? false)).length
}
