/** Literal-cell Excel delivery for retained inspection results. */
import ExcelJS from 'exceljs'
import { COMPLIANCE_RULES } from './rules.ts'
import { complianceFindingCopy, complianceProductConclusion } from './presentation-zh.ts'
import { WORKBOOK_CHECK_GROUPS, WORKBOOK_UNBOUND_SUMMARY, isCurrentComplianceFinding, isLegacyComplianceReport, isWorkbookUnavailableFinding } from './presentation.ts'
import type { ComplianceAsset, ComplianceCoverage, ComplianceFindingStatus, ComplianceProduct, ComplianceReport } from './types.ts'

const STATUS: Record<ComplianceFindingStatus, string> = {
  issue: '需修改', suspected: '待确认', 'needs-evidence': '待补充资料', unchecked: '暂无法判定',
}
const PART: Record<ComplianceAsset['part'], string> = { title: '标题', main: '主图', sku: '规格图', detail: '详情', unclassified: '未分类素材' }
const COVERAGE: Record<ComplianceCoverage['status'], string> = { complete: '已取得', partial: '只取得一部分', missing: '未取得' }
const STATE: Record<ComplianceProduct['state'], string> = {
  queued: '排队中', running: '检测中', 'awaiting-user': '等待登录', completed: '检测完成', failed: '检测未完成', cancelled: '已停止',
}
const WORKBOOK_RULE: Record<string, string> = {
  'master-source': '商品表格', 'master-code': '商品编码', 'master-composition': '商品成分', 'master-size': '商品尺寸',
  'master-approval': '运营上架确认', 'source-coverage': '检测范围', 'model-approval': '人物使用确认',
}

/**
 * Export a real XLSX workbook; source strings are never interpreted as formulas.
 * The product summary separates inspected-content judgments from pending evidence and unchecked counts.
 * @param report - Authorized, immutable report snapshot.
 * @returns XLSX bytes with product, finding and unchecked-item worksheets.
 */
export async function exportComplianceExcel(report: ComplianceReport): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  const summary = workbook.addWorksheet('商品汇总')
  const details = workbook.addWorksheet('问题明细')
  const unchecked = workbook.addWorksheet('暂无法判定')
  summary.addRow(['商品', '来源', '检测状态', '检查结果', '需修改（处）', '待确认（处）', '待补充资料（处）', '暂无法判定（条）', '检测范围', '规则版本', '模型',
    '表格核对依据', '工作表', '表格行', '名创货号', '聚水潭名称', '成分', '尺寸（不含须）', '运营可以上架', '表格未标尺寸单位时按'])
  const headings = ['商品', '部位', '原文件或链接', '判断', '规则', '原文或可见事实', '证据位置', '问题', '修改建议']
  details.addRow(headings)
  unchecked.addRow(headings)
  const bounded = (value: string): string => value.length > 32_767 ? value.slice(0, 32_700) + '…（已截断，请在原报告查看完整内容）' : value
  for (const product of report.products) {
    const findings = product.findings.filter(isCurrentComplianceFinding)
    const count = (status: ComplianceFindingStatus): number => findings.filter(item => item.status === status).length
    const workbookUnavailable = findings.filter(isWorkbookUnavailableFinding).length
    const missingReference = !isLegacyComplianceReport(report.rulesVersion) && product.state === 'completed'
      && product.masterRecord === undefined && !findings.some(item => item.ruleId.startsWith('master-'))
    const uncheckedCount = count('unchecked') - workbookUnavailable + ((workbookUnavailable > 0 || missingReference) ? WORKBOOK_CHECK_GROUPS : 0)
    const readImages = new Set((product.recognition ?? []).map(item => item.assetId))
    const unavailable = product.assets.filter(asset => asset.unavailableReason !== undefined || asset.kind === 'unsupported'
      || asset.kind === 'image' && !readImages.has(asset.id))
    const reference = product.masterRecord
    const referenceCells: (string | number)[] = reference === undefined
      ? ['尚未确认对应的表格商品', '', '', '', '', '', '', '', '']
      : ['已选定表格商品', reference.sheet, reference.row, reference.code, reference.name, reference.composition, reference.size,
        { checked: '☑ 已勾选', unchecked: '☐ 未勾选，请确认能否上架', unknown: '尚未确认能否上架' }[reference.approval],
        reference.sizeDefaultUnit ?? '未记录']
    const inspected = complianceProductConclusion(product, report.rulesVersion)
    summary.addRow([product.name, product.sourceUrl ?? '', STATE[product.state],
      inspected, count('issue'), count('suspected'), count('needs-evidence'), uncheckedCount,
      [...product.coverage.map(item => `${PART[item.part]}：${COVERAGE[item.status]}${item.reason === undefined ? '' : `（${item.reason}）`}`),
        ...unavailable.map(asset => `${asset.relativePath}：${asset.unavailableReason ?? '尚未读取'}`),
        ...(product.assets.length === 0 ? ['没有可检查的素材'] : [])].join('\n'),
      report.rulesVersion, report.model, ...referenceCells].map(value => typeof value === 'string' ? bounded(value) : value))
    if (missingReference) unchecked.addRow([
      product.name, '', product.sourceUrl ?? '', STATUS.unchecked, '商品表格', '', '商品表格',
      '这份报告没有保存商品表格的核对结果', '重新检测后核对表格',
    ].map(bounded))
    let wroteWorkbook = false
    for (const finding of findings) {
      const workbook = isWorkbookUnavailableFinding(finding)
      if (workbook && wroteWorkbook) continue
      if (workbook) wroteWorkbook = true
      const asset = product.assets.find(item => item.id === finding.evidence.assetId)
      const copy = workbook
        ? { summary: WORKBOOK_UNBOUND_SUMMARY, suggestion: '' }
        : complianceFindingCopy(finding)
      const rule = COMPLIANCE_RULES.find(rule => rule.id === finding.ruleId)?.label ?? WORKBOOK_RULE[finding.ruleId] ?? finding.ruleId
      const row = [product.name, asset === undefined ? '' : PART[asset.part], asset?.sourceUrl ?? asset?.relativePath ?? product.sourceUrl ?? '',
        STATUS[finding.status], rule,
        [finding.evidence.quote, ...(finding.evidence.related?.map(item => item.quote) ?? [])].filter(Boolean).join('\n'),
        [finding.evidence.location, ...(finding.evidence.related?.map(item => item.location) ?? [])].join('\n'),
        copy.summary, copy.suggestion].map(bounded)
      ;(finding.status === 'unchecked' ? unchecked : details).addRow(row)
    }
  }
  for (const sheet of workbook.worksheets) {
    sheet.views = [{ state: 'frozen', ySplit: 1 }]
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } }
    sheet.columns.forEach((column, index) => { column.width = index > 4 ? 42 : 22 })
    sheet.eachRow((row) => { row.eachCell((cell) => { cell.alignment = { vertical: 'top', wrapText: true } }) })
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer())
}
