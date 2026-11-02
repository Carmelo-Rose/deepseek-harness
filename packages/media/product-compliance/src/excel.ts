/** Literal-cell Excel delivery for retained inspection results. */
import ExcelJS from 'exceljs'
import { uncheckedMaterialCount, uncheckedSectionCount } from './coverage.ts'
import { RULES_VERSION } from './rules.ts'
import type { ComplianceFindingStatus, ComplianceReport } from './types.ts'

const STATUS: Record<ComplianceFindingStatus, string> = {
  issue: '发现问题', suspected: '疑似风险', 'needs-evidence': '待核验', unchecked: '未检测',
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
  const unchecked = workbook.addWorksheet('未检测项')
  summary.addRow(['商品', '来源', '状态', '已检图文判断', '发现问题', '疑似风险', '待核验', '未检测', '采集覆盖', '规则版本', '模型',
    '表格核对依据', '工作表', '表格行', '名创货号', '聚水潭名称', '成分', '尺寸（不含须）', '运营可以上架', '表格未标尺寸单位时按'])
  const headings = ['商品', '部位', '原文件或链接', '判断', '规则', '原文或可见事实', '证据位置', '问题', '修改建议']
  details.addRow(headings)
  unchecked.addRow(headings)
  const bounded = (value: string): string => value.length > 32_767 ? value.slice(0, 32_700) + '…（已截断，请在原报告查看完整内容）' : value
  for (const product of report.products) {
    const count = (status: ComplianceFindingStatus): number => product.findings.filter(item => item.status === status).length
    const hasProblem = count('issue') + count('suspected') > 0
    const missingReference = report.rulesVersion === RULES_VERSION && product.state === 'completed'
      && product.masterRecord === undefined && !product.findings.some(item => item.ruleId.startsWith('master-'))
    const uncheckedCount = Math.max(count('unchecked'), uncheckedSectionCount(product), uncheckedMaterialCount(product)) + Number(missingReference)
    const incomplete = uncheckedCount > 0
    const reference = product.masterRecord
    const referenceCells: (string | number)[] = reference === undefined
      ? ['未匹配或未取得表格依据', '', '', '', '', '', '', '', '']
      : ['已选定表格商品', reference.sheet, reference.row, reference.code, reference.name, reference.composition, reference.size,
        { checked: '☑ 已勾选', unchecked: '☐ 未勾选，需人工审核', unknown: '状态不明，需人工审核' }[reference.approval],
        reference.sizeDefaultUnit ?? '未记录']
    const inspected = product.state !== 'completed' ? '检查未完成'
      : count('issue') > 0 ? STATUS.issue : count('suspected') > 0 ? STATUS.suspected : incomplete ? '部分内容未检测' : '已检内容未发现问题'
    summary.addRow([product.name, product.sourceUrl ?? '', product.state === 'completed'
      ? hasProblem ? '需处理' : incomplete ? '部分未检测' : count('needs-evidence') > 0 ? '待核验' : '已检内容未发现问题' : product.state,
    inspected, count('issue'), count('suspected'), count('needs-evidence'), uncheckedCount,
    product.coverage.map(item => `${item.part}: ${item.status}${item.reason === undefined ? '' : ` (${item.reason})`}`).join('\n'),
    report.rulesVersion, report.model, ...referenceCells].map(value => typeof value === 'string' ? bounded(value) : value))
    if (missingReference) unchecked.addRow([
      product.name, '', product.sourceUrl ?? '', STATUS.unchecked, 'master-source', '', '商品表格',
      '商品表格核对结果缺失，未检测', '重新提交商品进行检测',
    ].map(bounded))
    for (const finding of product.findings) {
      const asset = product.assets.find(item => item.id === finding.evidence.assetId)
      const row = [product.name, asset?.part ?? '', asset?.sourceUrl ?? asset?.relativePath ?? product.sourceUrl ?? '',
        STATUS[finding.status], finding.ruleId,
        [finding.evidence.quote, ...(finding.evidence.related?.map(item => item.quote) ?? [])].filter(Boolean).join('\n'),
        [finding.evidence.location, ...(finding.evidence.related?.map(item => item.location) ?? [])].join('\n'),
        finding.summary, finding.suggestion].map(bounded)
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
