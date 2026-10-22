import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { exportComplianceExcel } from '../src/excel.ts'
import type { ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

describe('compliance Excel export', () => {
  it('exports three sheets and retains formula-looking source content as literal strings', async () => {
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: 'test', model: 'fixture',
      products: [{ id: 'product' as ComplianceProductId, name: '=HYPERLINK("https://example.test")', state: 'completed',
        assets: [], coverage: [], findings: [
          { id: '1', ruleId: 'other-brand', status: 'suspected', summary: '品牌待核实', suggestion: '核实品牌', evidence: { quote: '+SUM(A1)', location: 'L1' } },
          { id: '2', ruleId: 'source-coverage', status: 'unchecked', summary: '未检测', suggestion: '重新上传', evidence: { quote: '', location: 'a.pdf' } },
        ] }],
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['商品汇总', '问题明细', '未检测项'])
    expect(workbook.worksheets[0]?.getCell('A2').type).toBe(ExcelJS.ValueType.String)
    expect(workbook.worksheets[0]?.getCell('A2').text).toBe(report.products[0]?.name)
    expect(workbook.worksheets[1]?.getCell('F2').type).toBe(ExcelJS.ValueType.String)
    expect(workbook.worksheets[1]?.getCell('F2').text).toBe('+SUM(A1)')
    expect(workbook.worksheets[2]?.rowCount).toBe(2)
  })
})
