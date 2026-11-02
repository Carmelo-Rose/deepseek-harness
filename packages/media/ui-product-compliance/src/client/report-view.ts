/** Pure report projections used by filters and evidence navigation. */
import type { ComplianceFinding, ComplianceFindingStatus, ComplianceProduct, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { coverageParts, uncheckedMaterialCount, uncheckedSectionCount } from '@deepseek-ai/dsh-product-compliance/coverage'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceKey } from './locales.ts'

const RULE_LABELS: Readonly<Record<string, ComplianceKey>> = {
  'other-brand': 'rule.otherBrand', japanese: 'rule.japanese',
  'vulgar-endorsement': 'rule.endorsement', 'vulgar-promotion': 'rule.vulgarity', 'competitor-denigration': 'rule.denigration',
  'exaggerated-claim': 'rule.exaggerated', infringement: 'rule.authorization',
  'master-code': 'rule.masterCode', 'master-source': 'rule.masterSource', 'master-composition': 'rule.masterComposition',
  'master-size': 'rule.masterSize', 'master-approval': 'rule.masterApproval',
  'logo-presence-position': 'rule.logoPosition', 'logo-consistency': 'rule.logoConsistency', 'ip-brand-placement': 'rule.ipBrand',
  typo: 'rule.typo',
  'model-approval': 'rule.model', 'person-ai-watermark': 'rule.aiWatermark', 'source-coverage': 'rule.coverage',
}

/** Removed checks can remain in saved reports but do not belong to the current inspection. */
const EXCLUDED_RULES = new Set(['price-floor', 'approval-status', 'functional-claim', 'page-code', 'false-claim',
  'parameter-accuracy', 'parameter-conflict'])

/**
 * Decide whether a saved finding belongs to the current inspection scope.
 * @param finding - saved finding.
 * @returns whether it belongs to the current inspection scope.
 */
export function isCurrentFinding(finding: ComplianceFinding): boolean { return !EXCLUDED_RULES.has(finding.ruleId) }

/**
 * Classify a saved report revision against the workbook inspection rollout.
 * @param version - saved rule revision.
 * @returns whether the report predates the workbook inspection.
 */
export function isLegacyReport(version: string): boolean {
  const match = /^miniso-content-(\d{4}-\d{2}-\d{2})\.(\d+)$/u.exec(version)
  if (match === null) return true
  const date = match[1] ?? ''
  const revision = Number(match[2])
  return date < '2026-10-29' || date === '2026-10-29' && revision < 13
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
  for (const finding of findings.filter(isCurrentFinding)) counts[finding.status]++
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
    .filter(finding => isCurrentFinding(finding) && (status === '' || finding.status === status) && (ruleId === '' || finding.ruleId === ruleId))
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
export type ChecklistStatus = 'fix' | 'confirm' | 'ok' | 'partial' | 'record' | 'unchecked' | 'not-applicable'

/** One row of the company inspection sheet and the rules that answer it. */
export interface ChecklistRow {
  readonly key: ComplianceKey
  readonly rules: readonly string[]
  /** This row was not part of reports created before workbook checks. */
  readonly requiresMaster?: boolean
}

/** The inspection sheet, in the order the business uses. */
export const CHECKLIST: readonly ChecklistRow[] = [
  { key: 'row.japanese', rules: ['japanese'] },
  { key: 'row.vulgar', rules: ['vulgar-promotion', 'vulgar-endorsement'] },
  { key: 'row.denigration', rules: ['competitor-denigration'] },
  { key: 'row.falseClaim', rules: ['master-code', 'master-source'], requiresMaster: true },
  { key: 'row.masterApproval', rules: ['master-approval'], requiresMaster: true },
  { key: 'row.infringement', rules: ['infringement'] },
  { key: 'row.otherBrand', rules: ['other-brand'] },
  { key: 'row.logoPosition', rules: ['logo-presence-position'] },
  { key: 'row.logoConsistency', rules: ['logo-consistency'] },
  { key: 'row.ipBrand', rules: ['ip-brand-placement'] },
  { key: 'row.parameters', rules: ['master-composition', 'master-size'], requiresMaster: true },
  { key: 'row.exaggerated', rules: ['exaggerated-claim'] },
  { key: 'row.typo', rules: ['typo'] },
  { key: 'row.aiWatermark', rules: ['person-ai-watermark'] },
]

const RECORD_ONLY_RULES = new Set(['price-floor', 'approval-status', 'parameter-accuracy'])
const SCOPED_RULES = new Set([...CHECKLIST.flatMap(row => row.rules), 'model-approval'])

/**
 * Count images with retained recognition and identify images still needing it.
 * @param product - Saved assets and recognition records.
 * @returns Counts over submitted images only, with the remaining source files.
 */
export function imageRecognition(product: ComplianceProduct) {
  const recognized = new Set((product.recognition ?? []).map(result => result.assetId))
  const images = product.assets.filter(asset => asset.kind === 'image')
  const missing = images.filter(asset => !recognized.has(asset.id))
  return { total: images.length, done: images.length - missing.length, missing }
}

/** Unknown historical failures cannot establish which checks completed. */
function hasIncompleteScope(product: ComplianceProduct): boolean {
  return product.state !== 'completed' || uncheckedMaterialCount(product) > 0 || uncheckedSectionCount(product) > 0
    || product.findings.some(finding => isCurrentFinding(finding) && finding.status === 'unchecked' && !SCOPED_RULES.has(finding.ruleId))
}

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
    const findings = product.findings.filter(finding => isCurrentFinding(finding) && finding.status !== 'unchecked' && !isRecordPlaceholder(finding))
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
 * @param legacy - whether the saved report predates workbook checks.
 * @returns rows in sheet order, retaining each rule's failures without invalidating unrelated completed checks.
 */
export function checklist(product: ComplianceProduct, legacy = false): ChecklistResult[] {
  const incomplete = hasIncompleteScope(product)
  const images = imageRecognition(product)
  const partial = !legacy && product.state === 'completed' && images.done > 0 && images.missing.length > 0
    && uncheckedSectionCount(product) === 0 && uncheckedMaterialCount(product) === images.missing.length
    && !product.findings.some(finding => isCurrentFinding(finding) && finding.status === 'unchecked'
      && !SCOPED_RULES.has(finding.ruleId) && !(finding.ruleId === 'source-coverage'
        && images.missing.some(asset => asset.id === finding.evidence.assetId)))
  const rows: readonly ChecklistRow[] = product.findings.some(finding => finding.ruleId === 'model-approval')
    ? [...CHECKLIST, { key: 'rule.model', rules: ['model-approval'] }] : CHECKLIST
  return rows.map((row) => {
    const findings = product.findings.filter(finding => row.rules.includes(finding.ruleId) && !isRecordPlaceholder(finding))
    const inapplicable = product.state === 'completed' && product.sourceUrl === undefined
      && product.assets.length > 0 && row.key === 'row.logoPosition'
      && !product.assets.some(asset => asset.part === 'main' || asset.part === 'unclassified')
      && !product.coverage.some(section => section.part === 'main')
    const status: ChecklistStatus = findings.some(finding => finding.status === 'issue') ? 'fix'
      : findings.some(finding => finding.status !== 'unchecked') ? 'confirm'
        : findings.some(finding => finding.status === 'unchecked') ? 'unchecked' : inapplicable ? 'not-applicable'
          : row.requiresMaster === true && (legacy || product.masterRecord === undefined) ? 'unchecked'
            : incomplete ? partial ? 'partial' : 'unchecked' : 'ok'
    return { row, status, findings }
  })
}

/**
 * Retain the product-wide warning for incomplete material, reference checks, or individual rules.
 * @param product - saved material and collection results, including older reports.
 * @returns whether a clean product-wide judgment would overstate inspection coverage.
 */
export function hasUncheckedMaterial(product: ComplianceProduct): boolean {
  return hasIncompleteScope(product) || product.masterRecord === undefined
    || product.findings.some(finding => isCurrentFinding(finding) && finding.status === 'unchecked')
}

/**
 * Collect findings that belong to no sheet row and are not coverage notes.
 * @param product - saved product result.
 * @returns observations to show beside the sheet.
 */
export function otherFindings(product: ComplianceProduct): ComplianceFinding[] {
  const known = new Set(CHECKLIST.flatMap(row => row.rules))
  return product.findings.filter(finding => isCurrentFinding(finding) && !known.has(finding.ruleId) && finding.status !== 'unchecked')
}

/**
 * Name unavailable results, their source files, saved recovery advice, and material or reference gaps.
 * @param product - saved coverage records.
 * @param t - report locale dictionary.
 * @returns reasons and saved recovery advice, or a general note when the missing detail is unknown.
 */
export function coverageNotes(product: ComplianceProduct, t: TranslateNS<'productCompliance'>): string[] {
  const parts = coverageParts(product)
  const missingImages = new Set(imageRecognition(product).missing.map(asset => asset.id))
  const findings = product.findings.filter(finding => isCurrentFinding(finding) && finding.status === 'unchecked')
  const reasons = findings.map((finding) => {
    const location = product.assets.find(asset => asset.id === finding.evidence.assetId)?.relativePath ?? finding.evidence.location
    const reason = t('uncheckedFindingReason', { rule: ruleLabel(finding.ruleId, t), location, reason: finding.summary })
    const suggestion = finding.ruleId === 'source-coverage' && product.retryable === true
      && finding.evidence.assetId !== undefined && missingImages.has(finding.evidence.assetId)
      ? t('recognitionRetryHint') : finding.suggestion
    return suggestion.trim() === '' ? reason : t('uncheckedFindingAction', { reason, suggestion })
  })
  const notes = [...new Set(parts)].flatMap((part) => {
    const sections = product.coverage.filter(section => section.part === part)
    if (sections.length === 1 && sections[0]?.status === 'complete') return []
    const reason = sections.length === 1 ? sections[0]?.reason : undefined
    if (reason !== undefined && findings.some(finding => finding.summary.includes(reason))) return []
    return [reason === undefined ? t('coverageMissingRecord', { part: t(`part.${part}`) })
      : t('coverageReason', { part: t(`part.${part}`), reason })]
  })
  const recognized = new Set((product.recognition ?? []).map(result => result.assetId))
  const images = product.assets.filter(asset => asset.kind === 'image' && !recognized.has(asset.id)
    && !product.findings.some(finding => finding.status === 'unchecked' && !SCOPED_RULES.has(finding.ruleId) && finding.evidence.assetId === asset.id))
    .map(asset => t('recognitionMissing', { name: asset.relativePath }))
  const master = product.masterRecord === undefined ? [t('masterMissing')] : []
  const combined = [...new Set([...reasons, ...notes, ...images, ...master])]
  return combined.length > 0 ? combined : hasUncheckedMaterial(product) ? [t('coverageUnavailable')] : []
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
 * Identify detail images explicitly recorded as skipped brand introductions.
 * @param product - saved product result.
 * @returns ids of recorded skipped images.
 */
function skippedBrandIds(product: ComplianceProduct): Set<string> {
  return new Set((product.recognition ?? []).filter(result => result.observations.some(observation =>
    observation.kind === 'layout' && observation.scope === 'shop' && observation.description === '品牌介绍图已跳过检测'))
    .map(result => result.assetId))
}

/**
 * Name detail images recorded as excluded brand introductions.
 * @param product - saved product result.
 * @param t - report locale dictionary.
 * @returns ordered image positions.
 */
export function skippedBrandImages(product: ComplianceProduct, t: TranslateNS<'productCompliance'>): string[] {
  const skipped = skippedBrandIds(product)
  return product.assets.filter(asset => asset.part === 'detail' && asset.kind === 'image' && skipped.has(asset.id))
    .map(asset => assetPosition(product, asset.id, t)).filter((position): position is string => position !== undefined)
}

/** Make saved, older findings as clear as newly generated results.
 * @param finding - saved inspection finding.
 * @param t - report locale dictionary.
 * @returns a readable summary and action without changing the saved finding.
 */
export function findingCopy(finding: ComplianceFinding, t: TranslateNS<'productCompliance'>): { summary: string; suggestion: string } {
  if (finding.ruleId === 'source-coverage' && finding.summary === '商品内容归属未确认，已按图中文字和观察检查，请人工复核') {
    return { summary: t('legacyAttribution'), suggestion: t('legacyAttributionAction') }
  }
  if (finding.ruleId === 'typo' && finding.summary === '图片文字疑似错别字' && finding.evidence.quote !== '') {
    const correction = /^核对并改为“(.+)”$/u.exec(finding.suggestion)?.[1]
    if (correction !== undefined) return { summary: t('legacyTypo', { text: finding.evidence.quote, correction }), suggestion: t('legacyTypoAction') }
  }
  return { summary: finding.summary, suggestion: finding.suggestion }
}
