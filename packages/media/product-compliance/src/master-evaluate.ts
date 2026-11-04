/** Evidence-based reconciliation of visible product parameters and the master workbook. */
import { randomUUID } from 'node:crypto'
import { matchMasterProduct, normalizeMasterCode, type MasterComparison, type MasterProductMatch, type MasterValue } from './master-match.ts'
import type { MasterWorkbookSnapshot } from './master-workbook.ts'
import type { ComplianceAsset, ComplianceBox, ComplianceFinding, ComplianceProduct, ComplianceRecognition } from './types.ts'

/** Explicit user choices or independently verified facts used for this evaluation. */
export interface MasterEvaluationOptions {
  /** Name of the workbook sheet represented by the snapshot. */
  readonly sheetName: string
  /** Unit for workbook dimensions without an explicit unit; product evidence must state its own unit. */
  readonly sizeDefaultUnit: 'mm' | 'cm' | 'm'
  readonly selectedRow?: number
  readonly identityConflict?: boolean
}

/** Workbook reconciliation findings and the row-selection result. */
export interface MasterEvaluation {
  readonly findings: readonly ComplianceFinding[]
  readonly match?: MasterProductMatch
}

interface PageValues {
  readonly codes: MasterValue[]
  readonly names: MasterValue[]
  readonly composition: MasterValue[]
  readonly size: MasterValue[]
}

type ProductForEvaluation = Pick<ComplianceProduct, 'name' | 'sourceUrl' | 'assets' | 'recognition'>

const labelOnlyPattern = /^\s*(商品编码|商品货号|商品名称|商品材质|成分|商品尺寸|尺寸)(?:[ \t\u3000]*[（(]不?含须[）)])?\s*[:：]?\s*$/u
const componentPattern = /^\s*[\p{Script=Han}A-Za-z]{1,12}\s*[:：]?\s*\d+(?:\.\d+)?\s*%/u
const fibreLinePattern = /^\s*\d+(?:\.\d+)?\s*%\s*[\p{Script=Han}A-Za-z]/u

function valuesFromText(text: string, asset: ComplianceAsset, location: string, output: PageValues, box?: ComplianceBox): void {
  const lines = [...text.matchAll(/[^\r\n]+/gu)]
  for (const [index, line] of lines.entries()) {
    const inlinePattern =
      /^\s*(商品编码|商品货号|商品名称|商品材质|成分|商品尺寸|尺寸)(?:[ \t\u3000]*[（(]不?含须[）)])?(?:[ \t\u3000]*[:：][ \t\u3000]*|[ \t\u3000]+)(.{1,120}?)\s*$/u
    const inline = inlinePattern.exec(line[0])
    const labelOnly = inline === null ? labelOnlyPattern.exec(line[0]) : null
    let label = inline?.[1]
    let value = inline?.[2]?.trim()
    let quote = line[0].trim()
    let end = index
    if (labelOnly !== null) {
      const next = lines[index + 1]
      if (next === undefined) continue
      const nextText = next[0].trim()
      const gap = text.slice(line.index + line[0].length, next.index)
      if (gap !== '\n' && gap !== '\r\n') continue
      if (nextText === '' || nextText.length > 120
        || /^(?:商品编码|商品货号|商品名称|商品材质|成分|商品尺寸|尺寸)(?:\s*[:：]|\s*$)/u.test(nextText)) continue
      label = labelOnly[1]
      value = nextText
      quote = text.slice(line.index, next.index + next[0].length).trim()
      end = index + 1
    }
    if (label === undefined || value === undefined || value === '') continue
    if (label === '商品材质' || label === '成分') {
      while (true) {
        const previous = lines[end]
        const next = lines[end + 1]
        if (previous === undefined || next === undefined || !componentPattern.test(next[0]) && !fibreLinePattern.test(next[0])) break
        const gap = text.slice(previous.index + previous[0].length, next.index)
        if (gap !== '\n' && gap !== '\r\n') break
        value += `${fibreLinePattern.test(next[0]) ? '' : '；'}${next[0].trim()}`
        quote = text.slice(line.index, next.index + next[0].length).trim()
        end++
      }
    }
    if (/[；;]\s*(?:商品编码|商品货号|商品名称|商品材质|成分|商品尺寸|尺寸)\s*[:：]/u.test(value)) continue
    if ((label === '商品编码' || label === '商品货号') && !/^(?:MINISO-)?[a-z0-9][a-z0-9-]{1,79}$/iu.test(value)) continue
    const entry: MasterValue = { value, quote, assetId: asset.id, location, ...(box === undefined ? {} : { box }) }
    if (label === '商品编码' || label === '商品货号') output.codes.push(entry)
    else if (label === '商品名称') output.names.push(entry)
    else if (label === '商品材质' || label === '成分') output.composition.push(entry)
    else output.size.push(entry)
  }
}

type TextObservation = ComplianceRecognition['observations'][number]

function besideLabel(label: ComplianceBox, value: ComplianceBox): boolean {
  const middle = (box: ComplianceBox): number => box.y + box.height / 2
  return value.x >= label.x + label.width
    && Math.abs(middle(label) - middle(value)) <= Math.max(label.height, value.height) / 2
}

function nextComponent(previous: ComplianceBox, next: ComplianceBox): boolean {
  const gap = next.y - (previous.y + previous.height)
  return gap >= 0 && gap <= Math.max(previous.height, next.height)
    && (Math.abs(next.x - previous.x) <= Math.max(previous.width, next.width) / 2
      || next.x >= previous.x && next.x < previous.x + previous.width)
}

function joinedBox(boxes: readonly ComplianceBox[]): ComplianceBox {
  const x = Math.min(...boxes.map(box => box.x))
  const y = Math.min(...boxes.map(box => box.y))
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y }
}

function imageValues(observations: readonly TextObservation[], asset: ComplianceAsset, output: PageValues): void {
  const consumed = new Set<number>()
  for (let index = 0; index < observations.length; index++) {
    const first = observations[index]
    if (consumed.has(index) || first?.scope !== 'product') continue
    if (first.kind === 'other') {
      valuesFromText(first.description, asset, asset.relativePath, output, first.box)
      continue
    }
    if (first.kind !== 'text') continue
    const parts = [first.description]
    const boxes = first.box === undefined ? [] : [first.box]
    const labelOnly = labelOnlyPattern.exec(first.description)
    let previous = first
    if (labelOnly !== null && first.box !== undefined) {
      const labelBox = first.box
      const candidates = observations.flatMap((item, position) => {
        if (position === index || consumed.has(position) || item.scope !== 'product' || item.kind !== 'text'
          || item.box === undefined || labelOnlyPattern.test(item.description)) return []
        const beside = besideLabel(labelBox, item.box)
        if (!beside && !nextComponent(labelBox, item.box)) return []
        const value = item.description.trim()
        if (value.length === 0 || value.length > 120 || /[\r\n]/u.test(value)) return []
        if ((labelOnly[1] === '商品编码' || labelOnly[1] === '商品货号')
          && !/^(?:MINISO-)?[a-z0-9][a-z0-9-]{1,79}$/iu.test(value)) return []
        return [{ item, position, beside }]
      })
      // A value on the label's row outranks text that only starts below the label, such as a following remark.
      const chosen = candidates.some(candidate => candidate.beside) ? candidates.filter(candidate => candidate.beside) : candidates
      if (new Set(chosen.map(candidate => candidate.item.description.trim())).size !== 1) continue
      const candidate = chosen[0]
      if (candidate?.item.box === undefined) continue
      parts.push(candidate.item.description)
      boxes.push(candidate.item.box)
      previous = candidate.item
      for (const item of chosen) consumed.add(item.position)
    }
    const material = labelOnly?.[1] === '商品材质' || labelOnly?.[1] === '成分'
      || /^\s*(?:商品材质|成分)\s*[:：]/u.test(first.description)
    let ambiguous = false
    if (material && parts.length > (labelOnly === null ? 0 : 1)) {
      while (true) {
        if (previous.box === undefined) break
        const previousBox = previous.box
        const candidates = observations.flatMap((item, position) => {
          if (position === index || consumed.has(position) || item.scope !== 'product' || item.kind !== 'text'
            || item.box === undefined || !componentPattern.test(item.description) && !fibreLinePattern.test(item.description)
            || !nextComponent(previousBox, item.box)) return []
          return [{ item, position }]
        })
        const values = new Set(candidates.map(candidate => candidate.item.description.trim()))
        if (values.size === 0) break
        if (values.size !== 1) { ambiguous = true; break }
        const candidate = candidates[0]
        if (candidate?.item.box === undefined) break
        parts.push(candidate.item.description)
        boxes.push(candidate.item.box)
        previous = candidate.item
        for (const item of candidates) consumed.add(item.position)
      }
    }
    if (!ambiguous) valuesFromText(parts.join('\n'), asset, asset.relativePath, output,
      boxes.length === parts.length ? joinedBox(boxes) : undefined)
  }
}

function pageValues(product: ProductForEvaluation): PageValues {
  const output: PageValues = { codes: [], names: [], composition: [], size: [] }
  for (const asset of product.assets) {
    if (asset.part === 'unclassified' || asset.unavailableReason !== undefined) continue
    if (asset.kind === 'text') {
      for (const text of asset.texts ?? []) valuesFromText(text.text, asset, `${asset.relativePath} · ${text.location}`, output)
    } else if (asset.kind === 'image') {
      const recognition = product.recognition?.find(result => result.assetId === asset.id)
      if (recognition?.observations.some(item => item.scope === 'shop' && item.kind === 'layout'
        && item.description === '品牌介绍图已跳过检测') === true) continue
      imageValues(recognition?.observations ?? [], asset, output)
    }
  }
  return output
}

function distinctCategory(name: string): string | undefined {
  const categories = [
    ['鞋', /(?:鞋(?!带|垫|盒|架|柜|扣|油|刷|面|套|头)|靴(?!带|筒|盒))/u],
    ['围巾', /围巾(?!扣|夹|架|环)/u],
    ['帽', /帽(?!绳|带|檐|沿|扣|徽|架|夹|挂|钩|套(?!装)|饰)/u],
    ['毯', /毯(?!夹|架|袋)/u],
    ['袜', /袜(?!架|套|夹|带|盒)/u],
    ['手套', /手套(?!夹|架|扣|盒)/u],
  ] as const
  const matches = categories.filter(([, pattern]) => pattern.test(name))
  return matches.length === 1 ? matches[0]?.[0] : undefined
}

function categoriesConflict(pageName: string, workbookName: string): boolean {
  const page = distinctCategory(pageName)
  const workbook = distinctCategory(workbookName)
  return page !== undefined && workbook !== undefined && page !== workbook
}

function evidence(values: readonly MasterValue[], workbook?: string): ComplianceFinding['evidence'] {
  const [first, ...others] = values
  if (first === undefined) return { quote: '', location: workbook ?? '商品资料' }
  return {
    assetId: first.assetId, quote: first.quote,
    location: workbook === undefined ? first.location : `${first.location} · ${workbook}`,
    ...(first.box === undefined ? {} : { box: first.box }),
    ...(others.length === 0 ? {} : {
      related: others.map(item => ({ assetId: item.assetId, quote: item.quote, location: item.location })),
    }),
  }
}

function finding(ruleId: string, status: ComplianceFinding['status'], summary: string, suggestion: string,
  source: ComplianceFinding['evidence']): ComplianceFinding {
  return { id: randomUUID(), ruleId, status, summary, suggestion, evidence: source }
}

function unavailable(): ComplianceFinding[] {
  return [
    finding('master-source', 'unchecked', '无法打开商品表格', '请联系管理员检查商品表格后重试', { quote: '', location: '商品表格' }),
    ...['master-code', 'master-composition', 'master-size', 'master-approval'].map(rule =>
      finding(rule, 'unchecked', '商品表格还无法读取，这项暂时不能核对', '请联系管理员检查商品表格后重试', { quote: '', location: '商品表格' })),
  ]
}

function unresolved(match: Exclude<MasterProductMatch, { status: 'matched' }>, pageName: string, sheetName: string): ComplianceFinding[] {
  const summary: Record<typeof match.status, string> = {
    'missing-code': '还没有找到这个商品的编码',
    'ambiguous-code': '商品页面有多个不同编码',
    'not-found': `表格里没有找到商品编码 ${[...new Set(match.evidence.map(item => normalizeMasterCode(item.value)))].join('、')}`,
    'ambiguous-row': '表格中有多个相同货号',
    'identity-conflict': '货号对应的商品与当前商品不一致',
    'invalid-selection': '所选表格商品不可用',
  }
  const candidate = match.status === 'identity-conflict' ? match.candidates[0] : undefined
  const detail = candidate === undefined ? summary[match.status] : `页面商品 ${pageName} 与表格商品 ${candidate.name} 的品类不一致`
  const workbook = candidate === undefined ? undefined : `${sheetName} E${candidate.row}`
  const result: ComplianceFinding[] = [finding('master-code', 'needs-evidence', detail,
    '请选择表格中对应的商品', evidence(match.evidence, workbook))]
  for (const [rule, label] of [['master-composition', '材质'], ['master-size', '尺寸'], ['master-approval', '运营上架']] as const) {
    result.push(finding(rule, 'needs-evidence', `选定表格商品后才能核对${label}`, '请选择表格中对应的商品', { quote: '', location: '商品表格' }))
  }
  return result
}

function fieldFinding(ruleId: string, label: string, workbookLabel: string, column: string, row: number,
  field: MasterComparison, sheetName: string): ComplianceFinding | undefined {
  if (field.status === 'match') return undefined
  const workbook = `${sheetName} ${column}${row}`
  if (field.status === 'mismatch') {
    const value = field.evidence[0]?.value ?? ''
    return finding(ruleId, 'issue', `${label} ${value} 与表格${workbookLabel} ${field.expected} 不一致`,
      `对照 ${workbook} 核对${label}`, evidence(field.evidence, workbook))
  }
  const summaries: Record<NonNullable<MasterComparison['reason']>, string> = {
    'missing-workbook-value': `表格没有填写${workbookLabel}，请确认${label}`,
    'missing-page-value': `没有读到页面上的${label}，请查看原图确认`,
    'conflicting-page-values': `页面上有不同的${label}，请确认哪个正确`,
    'unsupported-value': `还不能确定${label}是否与表格一致`,
  }
  const expected = field.expected.trim()
  const reference = expected === '' ? '未填写' : field.expected
  const multipleParts = ruleId === 'master-composition' && ['unsupported-value', 'conflicting-page-values'].includes(field.reason ?? '')
    && field.evidence.some(item => /[；;]/u.test(item.value))
  const reason = multipleParts ? '商品不同部位的材质需要分别核对' : summaries[field.reason ?? 'unsupported-value']
  const summary = `${reason}；表格${workbookLabel}：${reference}`
  return finding(ruleId, 'needs-evidence', summary, `对照 ${workbook} 核对${label}`, evidence(field.evidence, workbook))
}

/**
 * Reconcile labelled product evidence against a single workbook snapshot.
 * @param product - submitted materials and their retained recognition results.
 * @param snapshot - the current workbook snapshot, or absence when it could not be read.
 * @param options - explicit operator selection and workbook dimension unit.
 * @returns traceable findings and the matching outcome.
 */
export function evaluateMasterProduct(product: ProductForEvaluation, snapshot: MasterWorkbookSnapshot | undefined,
  options: MasterEvaluationOptions): MasterEvaluation {
  if (snapshot === undefined) return { findings: unavailable() }
  const extracted = pageValues(product)
  const titles = product.assets.flatMap(asset => asset.part === 'title' && asset.kind === 'text' && asset.unavailableReason === undefined
    ? (asset.texts ?? []).map(item => item.text.trim()).filter(Boolean) : [])
  const names = [...new Set([...extracted.names.map(item => item.value), ...titles,
    ...(product.sourceUrl === undefined ? [] : [product.name])])]
  if (names.length === 0) names.push(product.name)
  const input = { ...extracted, ...options }
  let match = matchMasterProduct(snapshot.rows, input)
  const workbookName = match.status === 'matched' ? match.row.name : undefined
  if (workbookName !== undefined && options.selectedRow === undefined && names.some(name => categoriesConflict(name, workbookName))) {
    match = matchMasterProduct(snapshot.rows, { ...input, identityConflict: true })
  }
  if (match.status !== 'matched') return { findings: unresolved(match, [...new Set(names)].join('、'), options.sheetName), match }
  const findings = [
    fieldFinding('master-code', '商品编码', '货号', 'C', match.row.row, match.code, options.sheetName),
    fieldFinding('master-composition', '商品材质', '成分', 'F', match.row.row, match.composition, options.sheetName),
    fieldFinding('master-size', '商品尺寸', '尺寸', 'J', match.row.row, match.size, options.sheetName),
  ].filter((item): item is ComplianceFinding => item !== undefined)
  if (match.approval !== 'checked') {
    const quote = match.approval === 'unchecked' ? '☐' : ''
    const summary = match.approval === 'unchecked' ? '表格中的“运营可以上架”还未勾选' : '表格里还不能确认这个商品能否上架'
    findings.push(finding('master-approval', 'needs-evidence', summary, '请向运营确认能否上架',
      { quote, location: `${options.sheetName} B${match.row.row}` }))
  }
  return { findings, match }
}
