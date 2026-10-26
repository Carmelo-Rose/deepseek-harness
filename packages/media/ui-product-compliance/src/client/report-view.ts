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

/** How one inspection-sheet row reads to the operator. */
export type ChecklistStatus = 'fix' | 'confirm' | 'ok' | 'record' | 'unchecked'

/** One row of the company inspection sheet and the rules that answer it. */
export interface ChecklistRow {
  readonly key: ComplianceKey
  readonly rules: readonly string[]
  /** The row needs internal price or approval records; with no concrete finding it is never "ok". */
  readonly recordOnly?: boolean
}

/** The inspection sheet, in the order the business uses; store banners and reviews are out of scope. */
export const CHECKLIST: readonly ChecklistRow[] = [
  { key: 'row.price', rules: ['price-floor'], recordOnly: true },
  { key: 'row.japanese', rules: ['japanese'] },
  { key: 'row.vulgar', rules: ['vulgar-promotion', 'vulgar-endorsement'] },
  { key: 'row.denigration', rules: ['competitor-denigration'] },
  { key: 'row.falseClaim', rules: ['false-claim'] },
  { key: 'row.approval', rules: ['approval-status'], recordOnly: true },
  { key: 'row.infringement', rules: ['infringement'] },
  { key: 'row.otherBrand', rules: ['other-brand'] },
  { key: 'row.logoPosition', rules: ['logo-presence-position'] },
  { key: 'row.logoConsistency', rules: ['logo-consistency'] },
  { key: 'row.ipBrand', rules: ['ip-brand-placement'] },
  { key: 'row.parameters', rules: ['parameter-conflict', 'parameter-accuracy'] },
  { key: 'row.functional', rules: ['functional-claim'] },
  { key: 'row.exaggerated', rules: ['exaggerated-claim'] },
  { key: 'row.typo', rules: ['typo'] },
  { key: 'row.pageCode', rules: ['page-code'] },
  { key: 'row.model', rules: ['model-approval'] },
]

const RECORD_ONLY_RULES = new Set(['price-floor', 'approval-status', 'parameter-accuracy'])

/**
 * Recognize the fixed "needs internal records" entry added to every product, which carries no evidence.
 * @param finding - saved finding.
 * @returns whether it is that placeholder rather than an observation.
 */
export function isRecordPlaceholder(finding: ComplianceFinding): boolean {
  return RECORD_ONLY_RULES.has(finding.ruleId) && finding.evidence.quote === '' && finding.evidence.assetId === undefined
}

/**
 * Put blocked products first, then changes, confirmations, work in progress, and clean results.
 * @param products - saved products in collection order.
 * @returns a sorted copy retaining collection order within each priority.
 */
export function sortProducts(products: readonly ComplianceProduct[]): ComplianceProduct[] {
  return products.map((product) => {
    const findings = product.findings.filter(finding => finding.status !== 'unchecked' && !isRecordPlaceholder(finding))
    const priority = product.state === 'failed' || product.state === 'awaiting-user' ? 0
      : findings.some(finding => finding.status === 'issue') ? 1
        : findings.length > 0 ? 2 : product.state !== 'completed' ? 3 : 4
    return { product, priority }
  }).sort((left, right) => left.priority - right.priority).map(item => item.product)
}

/** One answered sheet row with the observations behind it. */
export interface ChecklistResult {
  readonly row: ChecklistRow
  readonly status: ChecklistStatus
  readonly findings: readonly ComplianceFinding[]
}

/**
 * Answer every sheet row for one product.
 * @param product - saved product result.
 * @returns rows in sheet order; rows without observations are "ok" only once the product completed.
 */
export function checklist(product: ComplianceProduct): ChecklistResult[] {
  const done = !hasUncheckedMaterial(product)
  return CHECKLIST.map((row) => {
    const findings = product.findings.filter(finding => row.rules.includes(finding.ruleId) && finding.status !== 'unchecked' && !isRecordPlaceholder(finding))
    const status: ChecklistStatus = findings.some(finding => finding.status === 'issue') ? 'fix'
      : findings.length > 0 ? 'confirm' : row.recordOnly === true ? 'record' : !done ? 'unchecked' : 'ok'
    return { row, status, findings }
  })
}

/**
 * Treat missing coverage records, unreadable files, and unfinished work as unchecked.
 * @param product - saved material and collection results, including older reports.
 * @returns whether a clean product-wide judgment would overstate inspection coverage.
 */
export function hasUncheckedMaterial(product: ComplianceProduct): boolean {
  return product.state !== 'completed' || product.findings.some(finding => finding.status === 'unchecked')
    || product.assets.some(asset => asset.kind === 'unsupported' || asset.unavailableReason !== undefined
      || asset.kind === 'image' && (asset.file === undefined || asset.width === undefined || asset.height === undefined)
      || asset.kind === 'text' && (asset.texts?.length ?? 0) === 0)
    || (product.sourceUrl === undefined && product.assets.some(asset => asset.part === 'unclassified')
      ? product.coverage.some(section => section.status !== 'complete')
      : (['title', 'main', 'sku', 'detail'] as const).some((part) => {
        const sections = product.coverage.filter(section => section.part === part)
        return sections.length !== 1 || sections[0]?.status !== 'complete'
      }))
}

/**
 * Collect findings that belong to no sheet row and are not coverage notes.
 * @param product - saved product result.
 * @returns observations to show beside the sheet.
 */
export function otherFindings(product: ComplianceProduct): ComplianceFinding[] {
  const known = new Set(CHECKLIST.flatMap(row => row.rules))
  return product.findings.filter(finding => !known.has(finding.ruleId) && finding.status !== 'unchecked')
}

/**
 * Describe what the inspection could not see, in operator words.
 * @param product - saved product result.
 * @returns de-duplicated sentences about missing sections and unreadable files.
 */
export function uncheckedNotes(product: ComplianceProduct): string[] {
  const notes = product.findings.filter(finding => finding.status === 'unchecked').map(finding => finding.summary)
  return [...new Set(notes)]
}

/**
 * List fragments the model could not attribute to the product, on images whose product content was still read.
 * @param product - saved product result, including retained image recognition.
 * @returns de-duplicated "file: description" lines; images with no product content are reported as unchecked instead.
 */
export function unattributedNotes(product: ComplianceProduct): string[] {
  const notes = (product.recognition ?? []).flatMap((recognition) => {
    if (!recognition.observations.some(observation => observation.scope === 'product')) return []
    const name = product.assets.find(asset => asset.id === recognition.assetId)?.relativePath ?? ''
    return recognition.observations.filter(observation => observation.scope === 'uncertain')
      .map(observation => name === '' ? observation.description : `${name}：${observation.description}`)
  })
  return [...new Set(notes)]
}

/**
 * Name where an asset sits on the listing, such as "主图第 2 张".
 * @param product - product owning the asset.
 * @param assetId - evidence asset.
 * @param t - report locale dictionary.
 * @returns readable position, or undefined when the asset is unknown.
 */
export function assetPosition(product: ComplianceProduct, assetId: string | undefined, t: TranslateNS<'productCompliance'>): string | undefined {
  const asset = product.assets.find(item => item.id === assetId)
  if (asset === undefined) return undefined
  const part = t(`part.${asset.part}`)
  if (asset.kind !== 'image') return t('positionText', { part })
  const ordinal = product.assets.filter(item => item.part === asset.part && item.kind === 'image').indexOf(asset) + 1
  return t('positionImage', { part, index: ordinal })
}

/**
 * Summarize which listing sections were read.
 * @param product - saved product result.
 * @param t - report locale dictionary.
 * @returns one line such as "标题、主图 5 张、SKU、详情 12 张".
 */
export function coverageLine(product: ComplianceProduct, t: TranslateNS<'productCompliance'>): string {
  const parts = (['title', 'main', 'sku', 'detail'] as const).flatMap((part) => {
    const assets = product.assets.filter(asset => asset.part === part && asset.kind !== 'unsupported')
    if (assets.length === 0) return []
    const images = assets.filter(asset => asset.kind === 'image').length
    return [images > 0 ? t('coverageImages', { part: t(`part.${part}`), count: images }) : t(`part.${part}`)]
  })
  return parts.join(t('listSeparator'))
}
