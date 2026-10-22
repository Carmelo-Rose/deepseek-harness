/** Pure report projections used by filters and evidence navigation. */
import type { ComplianceFinding, ComplianceFindingStatus, ComplianceProduct, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceKey } from './locales.ts'

const RULE_LABELS: Readonly<Record<string, ComplianceKey>> = {
  'other-brand': 'rule.otherBrand', japanese: 'rule.japanese',
  'vulgar-endorsement': 'rule.endorsement', 'vulgar-promotion': 'rule.vulgarity', 'competitor-denigration': 'rule.denigration',
  'exaggerated-claim': 'rule.exaggerated', 'false-claim': 'rule.falseClaim', 'functional-claim': 'rule.functional',
  'price-floor': 'rule.price', 'approval-status': 'rule.approval', infringement: 'rule.authorization',
  'logo-presence-position': 'rule.logoPosition', 'logo-consistency': 'rule.logoConsistency', 'ip-brand-placement': 'rule.ipBrand',
  'parameter-accuracy': 'rule.parameters', 'parameter-conflict': 'rule.parameterConflict', typo: 'rule.typo',
  'page-code': 'rule.pageCode', 'model-approval': 'rule.model', 'source-coverage': 'rule.coverage',
}

/** Four distinct judgments; pending evidence and unchecked material are not detected issues. */
export type FindingCounts = Record<ComplianceFindingStatus, number>

/**
 * Count the saved findings without applying the current display filters.
 * @param findings - complete report or product findings.
 * @returns separate counts for each judgment.
 */
export function findingCounts(findings: readonly ComplianceFinding[]): FindingCounts {
  const counts: FindingCounts = { issue: 0, suspected: 0, 'needs-evidence': 0, unchecked: 0 }
  for (const finding of findings) counts[finding.status]++
  return counts
}

/**
 * Name a rule in the merchant's language; raw identifiers remain diagnostic details.
 * @param ruleId - persisted rule identifier.
 * @param t - report locale dictionary.
 * @returns the business label or the generic inspection label.
 */
export function ruleLabel(ruleId: string, t: TranslateNS<'productCompliance'>): string {
  return t(RULE_LABELS[ruleId] ?? 'rule.other')
}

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
