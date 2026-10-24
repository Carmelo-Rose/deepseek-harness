import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { exportComplianceExcel } from '../src/excel.ts'
import type { ComplianceAssetId, ComplianceFindingStatus, ComplianceProduct, ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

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
    expect(workbook.worksheets[0]?.getCell('C2').text).toBe('需处理')
    expect(workbook.worksheets[0]?.getCell('D2').text).toBe('疑似风险')
    expect(workbook.worksheets[0]?.getCell('H2').value).toBe(1)
    expect(workbook.worksheets[1]?.getCell('F2').type).toBe(ExcelJS.ValueType.String)
    expect(workbook.worksheets[1]?.getCell('F2').text).toBe('+SUM(A1)')
    expect(workbook.worksheets[2]?.rowCount).toBe(2)
  })

  it('separates the inspected-content judgment from pending evidence and unfinished work', async () => {
    const cases: readonly {
      readonly name: string
      readonly state: ComplianceProduct['state']
      readonly statuses: readonly ComplianceFindingStatus[]
      readonly judgment: string
    }[] = [
      { name: '仅缺证明', state: 'completed', statuses: ['needs-evidence', 'needs-evidence', 'needs-evidence'], judgment: '已检内容未发现问题' },
      { name: '已发现问题', state: 'completed', statuses: ['issue', 'needs-evidence'], judgment: '发现问题' },
      { name: '疑似风险', state: 'completed', statuses: ['suspected'], judgment: '疑似风险' },
      { name: '检测失败', state: 'failed', statuses: [], judgment: '检查未完成' },
      { name: '检测中', state: 'running', statuses: [], judgment: '检查未完成' },
      { name: '已取消', state: 'cancelled', statuses: [], judgment: '检查未完成' },
    ]
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'failed', rulesVersion: 'test', model: 'fixture',
      products: cases.map((sample, index) => ({
        id: `product-${index}` as ComplianceProductId, name: sample.name, state: sample.state, assets: [],
        coverage: (['title', 'main', 'sku', 'detail'] as const).map(part => ({ part, status: 'complete' as const })),
        findings: sample.statuses.map((status, finding) => ({
          id: `${index}-${finding}`, ruleId: 'fixture', status, summary: '检查观察', suggestion: '补充资料',
          evidence: { quote: '', location: '商品资料' },
        })),
      })),
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    const summary = workbook.getWorksheet('商品汇总')
    expect(summary?.getCell('D1').text).toBe('已检图文判断')
    for (const [index, sample] of cases.entries()) {
      expect(summary?.getCell(`D${index + 2}`).text, sample.name).toBe(sample.judgment)
    }
    expect(summary?.getCell('C2').text).toBe('待核验')
    expect(summary?.getCell('E2').value).toBe(0)
    expect(summary?.getCell('F2').value).toBe(0)
    expect(summary?.getCell('G2').value).toBe(3)
    expect(summary?.getCell('H2').value).toBe(0)
    expect(workbook.getWorksheet('问题明细')?.rowCount).toBe(7)
  })

  it('does not mark unclassified uploaded screenshots as missing listing sections', async () => {
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: 'test', model: 'fixture',
      products: [{ id: 'upload' as ComplianceProductId, name: '截图', state: 'completed', findings: [], coverage: [],
        assets: [{ id: 'image' as ComplianceAssetId, relativePath: '截图.png', kind: 'image', part: 'unclassified' }] }],
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    expect(workbook.getWorksheet('商品汇总')?.getCell('D2').text).toBe('已检内容未发现问题')
    expect(workbook.getWorksheet('商品汇总')?.getCell('H2').value).toBe(0)
  })

  it('keeps source links, coverage reasons and bounded literal cells in exported evidence', async () => {
    const base: ComplianceProduct = { id: 'product' as ComplianceProductId, name: 'A'.repeat(33_000), state: 'completed',
      sourceUrl: 'https://item.example.test/1', assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main.png', part: 'main', kind: 'image', sourceUrl: 'https://img.example.test/1' }],
      coverage: [{ part: 'main', status: 'complete' }, { part: 'detail', status: 'missing', reason: '读取失败' }], findings: [] }
    const report: ComplianceReport = { version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: 'test', model: 'fixture', products: [base,
        { ...base, name: '部分未检测', findings: [{ id: '1', ruleId: 'source-coverage', status: 'unchecked', summary: '未检测', suggestion: '重传', evidence: { assetId: 'image' as ComplianceAssetId, quote: '', location: '主图' } },
          { id: '2', ruleId: 'source-coverage', status: 'unchecked', summary: '未检测', suggestion: '重传', evidence: { quote: '', location: '详情' } }] }] }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    expect(workbook.getWorksheet('商品汇总')?.getCell('A2').text).toHaveLength(32_718)
    expect(workbook.getWorksheet('商品汇总')?.getCell('C2').text).toBe('部分未检测')
    expect(workbook.getWorksheet('商品汇总')?.getCell('C3').text).toBe('部分未检测')
    expect(workbook.getWorksheet('商品汇总')?.getCell('I2').text).toBe('main: complete\ndetail: missing (读取失败)')
    expect(workbook.getWorksheet('未检测项')?.getCell('B2').text).toBe('main')
    expect(workbook.getWorksheet('未检测项')?.getCell('C2').text).toBe('https://img.example.test/1')
    expect(workbook.getWorksheet('未检测项')?.getCell('C3').text).toBe(base.sourceUrl)
  })
})
