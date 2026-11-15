/** Wireframe-3 counts derived from a saved report. Judgment rules are unchanged. */
import { uncheckedMaterialCount, uncheckedSectionCount } from './coverage.ts'
import { complianceFindingCopy } from './presentation-zh.ts'
import { WORKBOOK_CHECK_GROUPS, WORKBOOK_UNBOUND_SUMMARY, isCurrentComplianceFinding, isWorkbookUnavailableFinding } from './presentation.ts'
import type { ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReport } from './types.ts'

/** Placeholder rules that do not count as operator confirmations when they have no quote. */
const RECORD_ONLY_RULES = new Set(['price-floor', 'approval-status', 'parameter-accuracy'])

/** Priority rows included in the overview and the WeCom image. */
export const OVERVIEW_PRIORITY_LIMIT = 12

/** One product's stacked-bar counts. */
export interface ComplianceOverviewProduct {
  readonly productId: ComplianceProductId
  readonly name: string
  readonly fix: number
  readonly confirm: number
  readonly unchecked: number
}

/** One priority action. `fix` comes before `confirm`, then `unchecked`. */
export interface ComplianceOverviewAction {
  readonly productId: ComplianceProductId
  readonly productName: string
  readonly findingId: string
  readonly kind: 'fix' | 'confirm' | 'unchecked'
  readonly summary: string
}

/** Large counts, per-product bars, and the priority list for one report. */
export interface ComplianceOverview {
  readonly fix: number
  readonly confirm: number
  readonly unchecked: number
  readonly products: readonly ComplianceOverviewProduct[]
  readonly priority: readonly ComplianceOverviewAction[]
}

/**
 * Count a finding as something an operator must confirm.
 * @param finding - one retained finding.
 * @returns false for empty internal-record placeholders.
 */
export function isOverviewConfirmation(finding: ComplianceFinding): boolean {
  return (finding.status === 'suspected' || finding.status === 'needs-evidence')
    && !(RECORD_ONLY_RULES.has(finding.ruleId) && finding.evidence.quote === '')
}

/**
 * Count changes, confirmations, and the conservative unchecked minimum for one product.
 * @param product - saved product.
 * @returns the three overview counts. Unchecked is at least the unavailable sections or materials.
 */
export function overviewProductCounts(product: ComplianceProduct): { fix: number; confirm: number; unchecked: number } {
  const findings = product.findings.filter(isCurrentComplianceFinding)
  const uncheckedFindings = findings.filter(finding => finding.status === 'unchecked')
  const workbook = uncheckedFindings.filter(isWorkbookUnavailableFinding).length
  const uncheckedItems = uncheckedFindings.length - workbook + (workbook > 0 ? WORKBOOK_CHECK_GROUPS : 0)
  return {
    fix: findings.filter(finding => finding.status === 'issue').length,
    confirm: findings.filter(isOverviewConfirmation).length,
    unchecked: Math.max(uncheckedItems, uncheckedSectionCount(product), uncheckedMaterialCount(product)),
  }
}

/**
 * Build the overview from retained findings without changing them.
 * @param report - saved report.
 * @returns KPI totals, one bar per product, and the priority list.
 */
export function complianceOverview(report: ComplianceReport): ComplianceOverview {
  const products = report.products.map(product => ({
    productId: product.id, name: product.name, ...overviewProductCounts(product),
  }))
  const priority: ComplianceOverviewAction[] = []
  const kinds = ['fix', 'confirm', 'unchecked'] as const
  const workbookNoted = new Set<string>()
  for (const kind of kinds) {
    for (const product of report.products) {
      for (const finding of product.findings.filter(isCurrentComplianceFinding)) {
        const matched = kind === 'fix' ? finding.status === 'issue'
          : kind === 'confirm' ? isOverviewConfirmation(finding) : finding.status === 'unchecked'
        if (!matched || priority.length >= OVERVIEW_PRIORITY_LIMIT) continue
        if (kind === 'unchecked' && isWorkbookUnavailableFinding(finding)) {
          if (workbookNoted.has(product.id)) continue
          workbookNoted.add(product.id)
        }
        priority.push({
          productId: product.id, productName: product.name, findingId: finding.id, kind,
          summary: isWorkbookUnavailableFinding(finding) ? WORKBOOK_UNBOUND_SUMMARY : complianceFindingCopy(finding).summary,
        })
      }
    }
  }
  return {
    fix: products.reduce((sum, product) => sum + product.fix, 0),
    confirm: products.reduce((sum, product) => sum + product.confirm, 0),
    unchecked: products.reduce((sum, product) => sum + product.unchecked, 0),
    products, priority,
  }
}
