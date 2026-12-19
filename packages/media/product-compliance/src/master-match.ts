/** Conservative comparisons between traceable page values and one workbook product. */
import type { ComplianceAssetId, ComplianceBox } from './types.ts'
import type { MasterWorkbookRow } from './master-workbook.ts'

/** A page value and the exact material needed to find it again. */
export interface MasterValue {
  readonly value: string
  readonly quote: string
  readonly assetId: ComplianceAssetId
  readonly location: string
  readonly box?: ComplianceBox | undefined
}

/** Page values for the current product and an optional operator-selected workbook row. */
export interface MasterProductInput {
  readonly codes: readonly MasterValue[]
  readonly composition: readonly MasterValue[]
  readonly size: readonly MasterValue[]
  /** Unit used only when the workbook dimension omits a unit. Explicit units take precedence. */
  readonly sizeDefaultUnit: 'mm' | 'cm' | 'm'
  readonly selectedRow?: number
  /** True only when there is specific evidence that the matched row is a different product. */
  readonly identityConflict?: boolean
}

/** One field compared against the exact workbook text and page evidence. */
export interface MasterComparison {
  readonly status: 'match' | 'mismatch' | 'uncertain'
  /** Why this field cannot be confirmed, absent when a comparison is decisive. */
  readonly reason?: 'missing-workbook-value' | 'missing-page-value' | 'conflicting-page-values' | 'unsupported-value'
  readonly expected: string
  readonly evidence: readonly MasterValue[]
}

/** No record is selected until code identity or an explicit operator choice resolves it. */
export type MasterProductMatch = {
  readonly status: 'matched'
  readonly row: MasterWorkbookRow
  readonly code: MasterComparison
  readonly composition: MasterComparison
  readonly size: MasterComparison
  readonly approval: MasterWorkbookRow['approval']
} | {
  readonly status: 'missing-code' | 'ambiguous-code' | 'not-found' | 'ambiguous-row' | 'identity-conflict' | 'invalid-selection'
  readonly evidence: readonly MasterValue[]
  readonly candidates: readonly MasterWorkbookRow[]
}

/**
 * Strip the MINISO prefix without changing significant product-code characters.
 * @param value - an exact page or workbook code.
 * @returns the code used for exact lookup.
 */
export function normalizeMasterCode(value: string): string {
  return value.trim().replace(/^MINISO-/iu, '').trim()
}

function comparable(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, '')
}

const KNOWN_FIBRES = new Set(['棉', '聚酯纤维', '腈纶', '锦纶', '氨纶', '绵羊毛', '粘纤', '莱赛尔纤维', '莫代尔纤维'])
/** Label names that denote the same fibre as the canonical name, such as 粘纤 for 粘胶纤维 in FZ/T 01053. */
const FIBRE_ALIASES: Readonly<Record<string, string>> = { 羊毛: '绵羊毛', 粘胶纤维: '粘纤', 莱赛尔: '莱赛尔纤维', 莫代尔: '莫代尔纤维' }
interface Fibre { readonly name: string; readonly percent: number }

function fibres(value: string): readonly Fibre[] | undefined {
  const raw = comparable(value)
  const pattern = /(\d+(?:\.\d+)?)%([\p{Script=Han}A-Za-z]+)/gu
  const result: Fibre[] = []
  let end = 0
  for (const match of raw.matchAll(pattern)) {
    if (match.index !== end) return undefined
    const percent = Number(match[1])
    const name = match[2] === undefined ? undefined : FIBRE_ALIASES[match[2]] ?? match[2]
    if (name === undefined || !Number.isFinite(percent) || percent <= 0 || percent > 100
      || result.some(item => item.name === name)) return undefined
    result.push({ name, percent })
    end = match.index + match[0].length
  }
  const sum = result.reduce((total, item) => total + item.percent, 0)
  return end === raw.length && result.length > 0 && Math.abs(sum - 100) < 0.000001 ? result : undefined
}

function fibreSignature(items: readonly Fibre[]): string {
  return [...items].sort((a, b) => a.name.localeCompare(b.name)).map(item => `${item.name}:${item.percent}`).join('|')
}

function fibreComponents(value: string): readonly (readonly Fibre[])[] | undefined {
  const parts = value.split(/[；;]/u).map(part => part.replace(/^(?:面料|主料|主体|辅料|里料|衬里|内衬|汗带|填充物)[:：]?/u, ''))
  const parsed = parts.map(fibres)
  return parsed.every(item => item !== undefined) ? parsed : undefined
}

function simpleMaterial(value: string): boolean {
  return /^[\p{Script=Han}A-Za-z]+$/u.test(value) && value !== '无' && value !== '未知'
}

function compositionStatus(expected: string, values: readonly MasterValue[]): MasterComparison['status'] {
  const reference = comparable(expected)
  if (!reference || reference === '/' || values.length === 0) return 'uncertain'
  const page = values.map(item => comparable(item.value))
  if (page.some(item => !item || item === '/')) return 'uncertain'
  const referenceComponents = fibreComponents(reference)
  const parsedReference = referenceComponents?.length === 1 ? referenceComponents[0] : undefined
  const parsedPage = page.map(fibreComponents)
  if (parsedReference !== undefined && parsedPage.every(item => item !== undefined)) {
    const components = parsedPage.flat()
    const signatures = components.map(item => fibreSignature(item))
    if (new Set(signatures).size !== 1) return 'uncertain'
    if (signatures[0] === fibreSignature(parsedReference)) return 'match'
    const used = [...parsedReference, ...(components[0] ?? [])]
    return used.every(item => KNOWN_FIBRES.has(item.name)) ? 'mismatch' : 'uncertain'
  }
  return simpleMaterial(reference) && page.every(item => item === reference) ? 'match' : 'uncertain'
}

interface Dimension {
  readonly kind: 'pair' | 'range'
  readonly values: readonly number[]
}

function unitMultiplier(unit: string): number {
  switch (unit.toLowerCase()) {
    case 'mm': return 1
    case 'cm': return 10
    case 'm': return 1000
    default: return 0
  }
}

function dimension(value: string, defaultUnit: MasterProductInput['sizeDefaultUnit'] | undefined): Dimension | undefined {
  const raw = comparable(value).replace(/\(不?含须\)|不?含须/gu, '')
  const match = /^(\d+(?:\.\d+)?)(mm|cm|m)?([×x*\-–—~～至])(\d+(?:\.\d+)?)(mm|cm|m)?$/iu.exec(raw)
  if (match === null) return undefined
  const leftUnit = match[2] ?? match[5] ?? defaultUnit
  const rightUnit = match[5] ?? match[2] ?? defaultUnit
  if (leftUnit === undefined || rightUnit === undefined) return undefined
  const left = Number(match[1]) * unitMultiplier(leftUnit)
  const right = Number(match[4]) * unitMultiplier(rightUnit)
  if (!Number.isFinite(left) || !Number.isFinite(right) || left <= 0 || right <= 0) return undefined
  const kind = /^[×xX*]$/u.test(match[3] ?? '') ? 'pair' : 'range'
  return { kind, values: [left, right].sort((a, b) => a - b) }
}

function dimensionSignature(value: Dimension): string {
  return `${value.kind}:${value.values.join(':')}`
}

function sizeStatus(expected: string, values: readonly MasterValue[], defaultUnit: MasterProductInput['sizeDefaultUnit']): MasterComparison['status'] {
  const reference = dimension(expected, defaultUnit)
  if (reference === undefined || values.length === 0) return 'uncertain'
  const sizes = values.map(item => dimension(item.value, undefined))
  if (sizes.some(item => item === undefined || item.kind !== reference.kind)) return 'uncertain'
  const signatures = sizes.map(item => item === undefined ? '' : dimensionSignature(item))
  if (new Set(signatures).size !== 1) return 'uncertain'
  return signatures[0] === dimensionSignature(reference) ? 'match' : 'mismatch'
}

function codeStatus(expected: string, evidence: readonly MasterValue[]): MasterComparison['status'] {
  const code = normalizeMasterCode(expected)
  const codes = evidence.map(item => normalizeMasterCode(item.value))
  if (!code || codes.length === 0 || codes.some(item => !item) || new Set(codes).size !== 1) return 'uncertain'
  return codes[0] === code ? 'match' : 'mismatch'
}

function comparison(
  status: MasterComparison['status'], expected: string, evidence: readonly MasterValue[],
): MasterComparison {
  if (status !== 'uncertain') return { status, expected, evidence }
  const normalized = expected.trim()
  let reason: NonNullable<MasterComparison['reason']>
  if (!normalized || normalized === '/') reason = 'missing-workbook-value'
  else if (evidence.length === 0) reason = 'missing-page-value'
  else if (new Set(evidence.map(item => comparable(item.value))).size > 1) reason = 'conflicting-page-values'
  else reason = 'unsupported-value'
  return { status, expected, evidence, reason }
}

/**
 * Resolve the workbook row and compare only sufficiently clear page observations.
 * @param rows - rows from one stable workbook snapshot.
 * @param input - independently located page evidence and optional operator choice.
 * @returns a matched row with comparisons, or an explicit reason manual selection is required.
 */
export function matchMasterProduct(rows: readonly MasterWorkbookRow[], input: MasterProductInput): MasterProductMatch {
  const missing = (status: Exclude<MasterProductMatch['status'], 'matched'>, candidates: readonly MasterWorkbookRow[] = []): MasterProductMatch => ({
    status, evidence: input.codes, candidates,
  })
  let row: MasterWorkbookRow | undefined
  if (input.selectedRow !== undefined) {
    const selected = rows.filter(candidate => candidate.row === input.selectedRow)
    if (selected.length !== 1) return missing('invalid-selection', selected)
    row = selected[0]
  } else {
    const codes = [...new Set(input.codes.map(item => normalizeMasterCode(item.value)))]
    if (codes.length === 0 || codes.includes('')) return missing('missing-code')
    if (codes.length > 1) return missing('ambiguous-code')
    const candidates = rows.filter(candidate => normalizeMasterCode(candidate.code) === codes[0])
    if (candidates.length === 0) return missing('not-found')
    if (candidates.length > 1) return missing('ambiguous-row', candidates)
    if (input.identityConflict === true) return missing('identity-conflict', candidates)
    row = candidates[0]
  }
  if (row === undefined) return missing('invalid-selection')
  return {
    status: 'matched', row,
    code: comparison(codeStatus(row.code, input.codes), row.code, input.codes),
    composition: comparison(compositionStatus(row.composition, input.composition), row.composition, input.composition),
    size: comparison(sizeStatus(row.size, input.size, input.sizeDefaultUnit), row.size, input.size),
    approval: row.approval,
  }
}
