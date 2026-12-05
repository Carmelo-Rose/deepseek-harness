/** Browser-safe descriptions of retained findings without changing their evidence or judgment. */
import { uncheckedMaterialCount, uncheckedSectionCount } from './coverage.ts'
import type { ComplianceFinding, ComplianceProduct } from './types.ts'

const EXCLUDED_RULES = new Set(['price-floor', 'approval-status', 'functional-claim', 'page-code', 'false-claim', 'parameter-accuracy', 'parameter-conflict'])

/** Stable checklist identities whose labels belong to the receiving output. */
export type ComplianceCheckId = 'japanese' | 'vulgar' | 'denigration' | 'falseClaim' | 'masterApproval' | 'infringement' | 'otherBrand'
  | 'logoPosition' | 'logoConsistency' | 'ipBrand' | 'parameters' | 'exaggerated' | 'typo' | 'aiWatermark' | 'model'

/** One business check and the saved rules that answer it. */
export interface ComplianceCheckGroup {
  readonly id: ComplianceCheckId
  readonly rules: readonly string[]
  /** Workbook-based checks need a retained matching record. */
  readonly requiresMaster?: boolean
  /** This check does not apply to local material without any main-image section. */
  readonly mainImagesOnly?: boolean
}

/** Fixed report checks in their business order; historical model review is added only when present. */
export const COMPLIANCE_CHECK_GROUPS: readonly ComplianceCheckGroup[] = [
  { id: 'japanese', rules: ['japanese'] },
  { id: 'vulgar', rules: ['vulgar-promotion', 'vulgar-endorsement'] },
  { id: 'denigration', rules: ['competitor-denigration'] },
  { id: 'falseClaim', rules: ['master-code', 'master-source'], requiresMaster: true },
  { id: 'masterApproval', rules: ['master-approval'], requiresMaster: true },
  { id: 'infringement', rules: ['infringement'] },
  { id: 'otherBrand', rules: ['other-brand'] },
  { id: 'logoPosition', rules: ['logo-presence-position'], mainImagesOnly: true },
  { id: 'logoConsistency', rules: ['logo-consistency'] },
  { id: 'ipBrand', rules: ['ip-brand-placement'] },
  { id: 'parameters', rules: ['master-composition', 'master-size'], requiresMaster: true },
  { id: 'exaggerated', rules: ['exaggerated-claim'] },
  { id: 'typo', rules: ['typo'] },
  { id: 'aiWatermark', rules: ['person-ai-watermark'] },
]

const MODEL_CHECK: ComplianceCheckGroup = { id: 'model', rules: ['model-approval'] }
const SCOPED_RULES = new Set([...COMPLIANCE_CHECK_GROUPS.flatMap(group => group.rules), ...MODEL_CHECK.rules])

/** The judgment supported by one check's retained results and material. */
export type ComplianceCheckStatus = 'fix' | 'confirm' | 'ok' | 'partial' | 'unchecked' | 'not-applicable'

/** One derived checklist result, retaining overlapping findings and gaps. */
export interface ComplianceCheckResult {
  readonly group: ComplianceCheckGroup
  readonly status: ComplianceCheckStatus
  readonly findings: readonly ComplianceFinding[]
}

/**
 * Identify reports created before workbook checks were introduced.
 * @param version - Rule revision saved with the report.
 * @returns Whether the revision predates workbook inspection or is unknown.
 */
export function isLegacyComplianceReport(version: string): boolean {
  const match = /^miniso-content-(\d{4}-\d{2}-\d{2})\.(\d+)$/u.exec(version)
  if (match === null) return true
  const date = match[1] ?? ''
  const revision = Number(match[2])
  return date < '2026-10-29' || date === '2026-10-29' && revision < 13
}

/**
 * Distinguish a failed business check from an unknown product-wide inspection failure.
 * @param ruleId - Saved rule identifier.
 * @returns Whether failure of this rule leaves unrelated checks usable.
 */
export function isScopedComplianceRule(ruleId: string): boolean { return SCOPED_RULES.has(ruleId) }

/**
 * Determine whether retained material supports complete or partial checklist judgments.
 * @param product - Saved execution state, supplied material and inspection failures.
 * @param legacy - Whether the report predates workbook inspection.
 * @returns Global incompleteness and the narrowly supported partial-image exception.
 */
export function complianceInspectionScope(product: ComplianceProduct, legacy = false): { incomplete: boolean; partial: boolean } {
  const unavailableMaterial = uncheckedMaterialCount(product)
  const unavailableSections = uncheckedSectionCount(product)
  const unscoped = product.findings.filter(finding => isCurrentComplianceFinding(finding)
    && finding.status === 'unchecked' && !isScopedComplianceRule(finding.ruleId))
  const incomplete = product.state !== 'completed' || unavailableMaterial > 0 || unavailableSections > 0 || unscoped.length > 0
  const recognized = new Set((product.recognition ?? []).map(result => result.assetId))
  const images = product.assets.filter(asset => asset.kind === 'image')
  const missing = images.filter(asset => !recognized.has(asset.id))
  const partial = !legacy && product.state === 'completed' && images.length > missing.length && missing.length > 0
    && unavailableSections === 0 && unavailableMaterial === missing.length
    && unscoped.every(finding => finding.ruleId === 'source-coverage' && missing.some(asset => asset.id === finding.evidence.assetId))
  return { incomplete, partial }
}

/**
 * Derive each check's result without treating readable material as a completed assessment.
 * @param product - Saved product, including earlier findings retained during a retry.
 * @param legacy - Whether the report predates workbook inspection.
 * @returns Checklist results shared by report displays, exports and completion summaries.
 */
export function complianceCheckResults(product: ComplianceProduct, legacy = false): ComplianceCheckResult[] {
  const { incomplete, partial } = complianceInspectionScope(product, legacy)
  const groups = product.findings.some(finding => finding.ruleId === 'model-approval')
    ? [...COMPLIANCE_CHECK_GROUPS, MODEL_CHECK] : COMPLIANCE_CHECK_GROUPS
  return groups.map((group) => {
    const findings = product.findings.filter(finding => group.rules.includes(finding.ruleId))
    const inapplicable = product.state === 'completed' && product.sourceUrl === undefined && product.assets.length > 0
      && group.mainImagesOnly === true && !product.assets.some(asset => asset.part === 'main' || asset.part === 'unclassified')
      && !product.coverage.some(section => section.part === 'main')
    const status: ComplianceCheckStatus = findings.some(finding => finding.status === 'issue') ? 'fix'
      : findings.some(finding => finding.status !== 'unchecked') ? 'confirm'
        : findings.some(finding => finding.status === 'unchecked') ? 'unchecked' : inapplicable ? 'not-applicable'
          : group.requiresMaster === true && (legacy || product.masterRecord === undefined) ? 'unchecked'
            : incomplete ? partial ? 'partial' : 'unchecked' : 'ok'
    return { group, status, findings }
  })
}

/**
 * Keep only rules presented by the current inspection report.
 * @param finding - A retained finding, including results from earlier rule versions.
 * @returns Whether this finding belongs in current report views and exports.
 */
export function isCurrentComplianceFinding(finding: Pick<ComplianceFinding, 'ruleId'>): boolean {
  return !EXCLUDED_RULES.has(finding.ruleId)
}

/** One sentence for the three workbook groups when no sheet can be read. */
export const WORKBOOK_UNBOUND_SUMMARY = '没有可用的商品表格，商品编码、运营上架确认、成分与尺寸 3 项未核对。需要核对请联系管理员配置商品表格。'

/** Workbook checks that share one unavailable explanation. */
export const WORKBOOK_CHECK_GROUPS = COMPLIANCE_CHECK_GROUPS.filter(group => group.requiresMaster === true).length

const WORKBOOK_UNAVAILABLE_SUMMARIES = new Set([
  '无法打开商品表格',
  '商品表格还无法读取，这项暂时不能核对',
  WORKBOOK_UNBOUND_SUMMARY,
])

/**
 * Whether a saved finding is one of the workbook-unavailable rows.
 * @param finding - retained finding.
 * @returns true for the historical per-field rows and the current single row.
 */
export function isWorkbookUnavailableFinding(finding: Pick<ComplianceFinding, 'ruleId' | 'status' | 'summary'>): boolean {
  return finding.status === 'unchecked' && finding.ruleId.startsWith('master-') && WORKBOOK_UNAVAILABLE_SUMMARIES.has(finding.summary)
}

/**
 * Whether the saved workbook findings say the sheet could not be read.
 * A product with no workbook findings keeps the existing row picker.
 * @param product - saved product.
 * @returns true when at least one workbook finding is present and every one of them is the unavailable row.
 */
export function isUnboundWorkbook(product: Pick<ComplianceProduct, 'masterRecord' | 'findings'>): boolean {
  if (product.masterRecord !== undefined) return false
  const workbook = product.findings.filter(finding => finding.ruleId.startsWith('master-'))
  return workbook.length > 0 && workbook.every(isWorkbookUnavailableFinding)
}

/** Facts needed by each output's own language templates. */
export type ComplianceFindingDescription =
  | { readonly kind: 'original'; readonly summary: string; readonly suggestion: string }
  | { readonly kind: 'attribution' }
  | { readonly kind: 'typo'; readonly text: string; readonly correction: string }
  | { readonly kind: 'watermark-unconfirmed' }
  | { readonly kind: 'retry-check'; readonly summary: string }
  | { readonly kind: 'workbook-unbound' }

/**
 * Recognize known wording while keeping unknown historical text unchanged.
 * @param finding - Saved finding; the function never mutates it or its evidence.
 * @returns Language-independent facts for a short description and next action.
 */
export function describeComplianceFinding(finding: ComplianceFinding): ComplianceFindingDescription {
  if (finding.ruleId === 'source-coverage' && (finding.summary === '商品内容归属未确认，已按图中文字和观察检查，请人工复核'
    || finding.summary === '不确定图片内容是否属于这个商品，请看一下')) return { kind: 'attribution' }
  if (finding.ruleId === 'typo' && finding.summary === '图片文字疑似错别字' && finding.evidence.quote !== '') {
    const correction = /^核对并改为“(.+)”$/u.exec(finding.suggestion)?.[1]
    if (correction !== undefined) return { kind: 'typo', text: finding.evidence.quote, correction }
  }
  if (isWorkbookUnavailableFinding(finding)) return { kind: 'workbook-unbound' }
  if (finding.ruleId === 'person-ai-watermark' && finding.status === 'unchecked') return { kind: 'watermark-unconfirmed' }
  if (finding.status === 'unchecked' && finding.suggestion === '补充清晰完整的素材或修复模型配置后补查') {
    return { kind: 'retry-check', summary: finding.summary }
  }
  return { kind: 'original', summary: finding.summary, suggestion: finding.suggestion }
}
