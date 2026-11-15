/** Pure report projections used by filters and evidence navigation. */
import type { ComplianceAsset, ComplianceAssetId, ComplianceFinding, ComplianceFindingStatus, ComplianceProduct, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { coverageParts } from '@deepseek-ai/dsh-product-compliance/coverage'
import { COMPLIANCE_CHECK_GROUPS, complianceCheckResults, complianceInspectionScope, describeComplianceFinding,
  isCurrentComplianceFinding, isLegacyComplianceReport, isUnboundWorkbook, isWorkbookUnavailableFinding,
  type ComplianceCheckGroup, type ComplianceCheckId } from '@deepseek-ai/dsh-product-compliance/presentation'
import { assertNever } from '@deepseek-ai/dsh-util-values'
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

/**
 * Decide whether a saved finding belongs to the current inspection scope.
 * @param finding - saved finding.
 * @returns whether it belongs to the current inspection scope.
 */
export function isCurrentFinding(finding: ComplianceFinding): boolean { return isCurrentComplianceFinding(finding) }

/**
 * Classify a saved report revision against the workbook inspection rollout.
 * @param version - saved rule revision.
 * @returns whether the report predates the workbook inspection.
 */
export function isLegacyReport(version: string): boolean {
  return isLegacyComplianceReport(version)
}

/**
 * Explain known saved startup failures in the report's language.
 * @param message - retained failure, when available.
 * @param t - receiving report's locale dictionary.
 * @returns the localized startup explanation or the original specific failure.
 */
export function failureCopy(message: string | undefined, t: TranslateNS<'productCompliance'>): string {
  return message === 'Background task could not be admitted' ? t('admissionFailed') : message ?? t('cardFailedUnknown')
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

const CHECK_LABELS: Readonly<Record<ComplianceCheckId, ComplianceKey>> = {
  japanese: 'row.japanese', vulgar: 'row.vulgar', denigration: 'row.denigration', falseClaim: 'row.falseClaim',
  masterApproval: 'row.masterApproval', infringement: 'row.infringement', otherBrand: 'row.otherBrand',
  logoPosition: 'row.logoPosition', logoConsistency: 'row.logoConsistency', ipBrand: 'row.ipBrand',
  parameters: 'row.parameters', exaggerated: 'row.exaggerated', typo: 'row.typo', aiWatermark: 'row.aiWatermark', model: 'rule.model',
}

function checklistRow(group: ComplianceCheckGroup): ChecklistRow {
  return { key: CHECK_LABELS[group.id], rules: group.rules,
    ...(group.requiresMaster === undefined ? {} : { requiresMaster: group.requiresMaster }) }
}

/** The inspection sheet's localized names follow the shared business checks. */
export const CHECKLIST: readonly ChecklistRow[] = COMPLIANCE_CHECK_GROUPS.map(checklistRow)

const RECORD_ONLY_RULES = new Set(['price-floor', 'approval-status', 'parameter-accuracy'])

/**
 * Count images with retained recognition and identify images still needing it.
 * @param product - Saved assets and recognition records.
 * @returns Counts over submitted images only, with the remaining source files.
 */
export function imageRecognition(product: ComplianceProduct): {
  total: number
  done: number
  missing: ComplianceAsset[]
  recorded: boolean
} {
  const recognized = new Set((product.recognition ?? []).map(result => result.assetId))
  const images = product.assets.filter(asset => asset.kind === 'image')
  const missing = images.filter(asset => !recognized.has(asset.id))
  return { total: images.length, done: images.length - missing.length, missing, recorded: product.recognition !== undefined }
}

/** Unknown historical failures cannot establish which checks completed. */
function hasIncompleteScope(product: ComplianceProduct): boolean {
  return complianceInspectionScope(product).incomplete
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
  return complianceCheckResults(product, legacy).map(({ group, status, findings }) => ({
    row: checklistRow(group), status, findings,
  }))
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
 * Separate completed checks from findings and gaps for every report surface.
 * @param product - saved product, including retained results during a retry.
 * @param legacy - whether the saved report predates the current checklist.
 * @returns the findings and independent category counts; unavailable checks can overlap findings.
 */
export function inspectionSummary(product: ComplianceProduct, legacy = false): {
  rows: ChecklistResult[]
  fixes: ComplianceFinding[]
  confirmations: ComplianceFinding[]
  completeChecks: number
  partialChecks: number
  uncheckedChecks: number
  unchecked: boolean
  hasResults: boolean
  countsKnown: boolean
} {
  const rows = checklist(product, legacy)
  const findings = product.findings.filter(finding => isCurrentFinding(finding) && !isRecordPlaceholder(finding))
  const fixes = findings.filter(finding => finding.status === 'issue')
  const confirmations = findings.filter(finding => finding.status === 'suspected' || finding.status === 'needs-evidence')
  const completeChecks = rows.filter(row => row.status === 'ok').length
  const partialChecks = rows.filter(row => row.status === 'partial').length
  const uncheckedRows = rows.filter(row => row.status === 'unchecked' || row.findings.some(finding => finding.status === 'unchecked'))
  const uncheckedChecks = uncheckedRows.length
  const images = imageRecognition(product)
  return { rows, fixes, confirmations, completeChecks, partialChecks, uncheckedChecks,
    unchecked: legacy || hasUncheckedMaterial(product),
    hasResults: fixes.length + confirmations.length + completeChecks + partialChecks > 0,
    countsKnown: !legacy && (images.total === 0 || images.recorded) }
}

/** One unavailable check or material with its original explanation kept below the short summary. */
export interface CoverageEntry {
  readonly key: string
  readonly label: string
  readonly summary: string
  readonly suggestion?: string
  readonly assetId?: ComplianceAssetId
  readonly details: readonly string[]
}

/**
 * Describe incomplete checks without repeating diagnostics in the product conclusion.
 * @param product - saved findings, materials, and workbook reference.
 * @param t - receiving report's locale dictionary.
 * @returns individually addressable explanations with original evidence retained.
 */
export function coverageEntries(product: ComplianceProduct, t: TranslateNS<'productCompliance'>): CoverageEntry[] {
  const unbound = isUnboundWorkbook(product)
  const findings = product.findings.filter(finding => isCurrentFinding(finding) && finding.status === 'unchecked'
    && !(unbound && isWorkbookUnavailableFinding(finding)))
  const entries: CoverageEntry[] = findings.map((finding) => {
    const asset = product.assets.find(item => item.id === finding.evidence.assetId)
    const copy = findingCopy(finding, t)
    return { key: `finding:${finding.id}`, label: ruleLabel(finding.ruleId, t), summary: copy.summary,
      ...(copy.suggestion.trim() === '' ? {} : { suggestion: copy.suggestion }),
      ...(asset?.kind === 'image' ? { assetId: asset.id } : {}),
      details: [...new Set([asset?.relativePath, finding.evidence.location, finding.evidence.quote, finding.summary, finding.suggestion]
        .filter((value): value is string => value !== undefined && value.trim() !== '' && value !== copy.summary && value !== copy.suggestion))] }
  })
  for (const part of new Set(coverageParts(product))) {
    const sections = product.coverage.filter(section => section.part === part)
    if (sections.length === 1 && sections[0]?.status === 'complete') continue
    const reasons = sections.flatMap(section => section.reason === undefined ? [] : [section.reason])
    if (reasons.length > 0 && reasons.every(reason => findings.some(finding => finding.summary.includes(reason)))) continue
    entries.push({ key: `part:${part}`, label: t(`part.${part}`), summary: t('coverageNoResult'), details: reasons })
  }
  const images = imageRecognition(product)
  if (images.total > 0 && !images.recorded) {
    entries.push({ key: 'recognition-record', label: t('assets'), summary: t('recognitionUnavailable'), details: [] })
  } else {
    for (const asset of images.missing) {
      if (findings.some(finding => finding.ruleId === 'source-coverage' && finding.evidence.assetId === asset.id)) continue
      entries.push({ key: `image:${asset.id}`, label: assetPosition(product, asset.id, t) ?? asset.relativePath,
        summary: t('recognitionMissing', { name: asset.relativePath.split(/[\\/]/u).at(-1) ?? asset.relativePath }),
        assetId: asset.id, details: [asset.relativePath] })
    }
  }
  if (unbound) {
    entries.push({ key: 'workbook-unbound', label: t('workbookUnboundTitle'), summary: t('workbookUnbound'), details: [] })
  } else if (product.masterRecord === undefined && !product.findings.some(finding => isCurrentFinding(finding) && finding.ruleId.startsWith('master-'))) {
    entries.push({ key: 'master-record', label: t('masterEvidence'), summary: t('masterMissing'), details: [] })
  }
  if (entries.length === 0 && hasUncheckedMaterial(product)) {
    entries.push({ key: 'coverage-record', label: t('coverage'), summary: t('coverageUnavailable'), details: [] })
  }
  return entries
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
  const description = describeComplianceFinding(finding)
  switch (description.kind) {
    case 'attribution': return { summary: t('legacyAttribution'), suggestion: t('legacyAttributionAction') }
    case 'typo': return { summary: t(finding.status === 'issue' ? 'legacyTypo' : 'legacyTypoUncertain', { text: description.text, correction: description.correction }),
      suggestion: t(finding.status === 'issue' ? 'legacyTypoAction' : 'legacyTypoUncertainAction') }
    case 'watermark-unconfirmed': return { summary: t('watermarkUnconfirmed'), suggestion: t('retryCheckSuggestion') }
    case 'retry-check': return { summary: description.summary, suggestion: t('retryCheckSuggestion') }
    case 'workbook-unbound': return { summary: t('workbookUnbound'), suggestion: '' }
    case 'original': return { summary: description.summary, suggestion: description.suggestion }
    default: return assertNever(description)
  }
}
