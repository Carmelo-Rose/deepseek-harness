import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { exportComplianceExcel } from '../src/excel.ts'
import { RULES_VERSION } from '../src/rules.ts'
import type { ComplianceAsset, ComplianceAssetId, ComplianceFindingStatus, ComplianceProduct, ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

const copy: ComplianceAsset = { id: 'copy' as ComplianceAssetId, relativePath: 'copy.txt', part: 'unclassified', kind: 'text',
  texts: [{ text: '商品资料', location: 'L1' }] }
function readableImage(id: string, part: ComplianceAsset['part']): ComplianceAsset {
  return { id: id as ComplianceAssetId, relativePath: `${id}.png`, kind: 'image', part, width: 1, height: 1,
    file: { attachmentId: id as NonNullable<ComplianceAsset['file']>['attachmentId'], name: `${id}.png`, bytes: 1 } }
}
const recognizedImages = (assets: readonly ComplianceAsset[]): NonNullable<ComplianceProduct['recognition']> => assets.map(asset => ({
  key: asset.id, assetId: asset.id, text: 'MINISO', observations: [{ kind: 'text', scope: 'product', description: 'MINISO' }], uncertain: false,
}))

describe('compliance Excel export', () => {
  it('keeps empty material and missing image recognition incomplete in current and historical exports', async () => {
    const image = { id: 'image' as ComplianceAssetId, relativePath: 'image.png', kind: 'image' as const, part: 'unclassified' as const,
      width: 1, height: 1, file: { attachmentId: 'image' as NonNullable<ComplianceProduct['assets'][number]['file']>['attachmentId'], name: 'image.png', bytes: 1 } }
    for (const rulesVersion of [RULES_VERSION, 'miniso-content-2026-10-29.15']) {
      const report: ComplianceReport = { version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
        createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion, model: 'fixture',
        products: [[], [image]].map((assets, index) => ({ id: `product-${index}` as ComplianceProductId,
          name: `缺素材${index}`, state: 'completed', assets, coverage: [], findings: [],
          masterRecord: { sheet: '2026秋冬款', row: 1, code: '62609132', name: '帽子', composition: '100%棉', size: '55-60', approval: 'checked' },
        })),
      }
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
      const summary = workbook.getWorksheet('商品汇总')
      for (const row of [2, 3]) {
        expect(summary?.getCell(`C${row}`).text).toBe('部分未检测')
        expect(summary?.getCell(`D${row}`).text).toBe('部分内容未检测')
        expect(summary?.getCell(`H${row}`).value).toBe(1)
      }
    }
  })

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
        id: `product-${index}` as ComplianceProductId, name: sample.name, state: sample.state, assets: [copy], coverage: [],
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
    const assets = [readableImage('screenshot', 'unclassified')]
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: 'test', model: 'fixture',
      products: [{ id: 'upload' as ComplianceProductId, name: '截图', state: 'completed', findings: [], coverage: [],
        assets, recognition: recognizedImages(assets) }],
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

  it('exports classified folder coverage without clearing retained gaps or incomplete listings', async () => {
    const assets = [readableImage('sku', 'sku'), readableImage('detail', 'detail')]
    const product: ComplianceProduct = {
      id: 'folder' as ComplianceProductId, name: '文件夹素材', state: 'completed', findings: [],
      assets, recognition: recognizedImages(assets),
      coverage: [{ part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' }],
      masterRecord: { sheet: '2026秋冬款', row: 1, code: '62609132', name: '帽子', composition: '100%棉', size: '均码', approval: 'checked' },
    }
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: RULES_VERSION, model: 'fixture',
      products: [product,
        { ...product, id: 'historical' as ComplianceProductId,
          coverage: [...product.coverage, { part: 'title', status: 'missing', reason: '未取得标题' }] },
        { ...product, id: 'listing' as ComplianceProductId, sourceUrl: 'https://item.taobao.com/item.htm?id=1' },
        { ...product, id: 'missing-record' as ComplianceProductId, coverage: [{ part: 'detail', status: 'complete' }] }],
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    const summary = workbook.getWorksheet('商品汇总')
    expect(summary?.getCell('C2').text).toBe('已检内容未发现问题')
    expect(summary?.getCell('I2').text).toBe('sku: complete\ndetail: complete')
    for (const row of [3, 4, 5]) expect(summary?.getCell(`D${row}`).text).toBe('部分内容未检测')
    expect(summary?.getCell('I3').text).toContain('title: missing (未取得标题)')
  })

  it('exports the retained workbook evidence for matched products and marks missing evidence', async () => {
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: 'test', model: 'fixture',
      products: [
        { id: 'matched' as ComplianceProductId, name: '已匹配', state: 'completed', assets: [], coverage: [], findings: [],
          masterRecord: { sheet: '2026秋冬款', row: 58, code: '62608275', name: '=HYPERLINK("https://example.test")',
            composition: '100%棉', size: '55cm-60cm', approval: 'checked' } },
        { id: 'pending' as ComplianceProductId, name: '未匹配', state: 'completed', assets: [], coverage: [], findings: [] },
        { id: 'unchecked' as ComplianceProductId, name: '未勾选', state: 'completed', assets: [], coverage: [], findings: [],
          masterRecord: { sheet: '2026秋冬款', row: 59, code: '62608276', name: '测试',
            composition: '/', size: '均码', approval: 'unchecked' } },
        { id: 'unknown' as ComplianceProductId, name: '状态未知', state: 'completed', assets: [], coverage: [], findings: [],
          masterRecord: { sheet: '2026秋冬款', row: 60, code: '62608277', name: '测试',
            composition: '', size: '', approval: 'unknown' } },
      ],
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    const summary = workbook.getWorksheet('商品汇总')
    expect(summary?.getCell('L1').text).toBe('表格核对依据')
    expect(summary?.getCell('L2').text).toBe('已选定表格商品')
    expect(summary?.getCell('M2').text).toBe('2026秋冬款')
    expect(summary?.getCell('N2').value).toBe(58)
    expect(summary?.getCell('O2').text).toBe('62608275')
    expect(summary?.getCell('P2').type).toBe(ExcelJS.ValueType.String)
    expect(summary?.getCell('P2').text).toBe('=HYPERLINK("https://example.test")')
    expect(summary?.getCell('Q2').text).toBe('100%棉')
    expect(summary?.getCell('R2').text).toBe('55cm-60cm')
    expect(summary?.getCell('S2').text).toBe('☑ 已勾选')
    expect(summary?.getCell('L3').text).toBe('未匹配或未取得表格依据')
    expect(summary?.getCell('S4').text).toBe('☐ 未勾选，需人工审核')
    expect(summary?.getCell('S5').text).toBe('状态不明，需人工审核')
  })


  it('does not report a current clean result when the workbook check has no retained outcome', async () => {
    const report: ComplianceReport = {
      version: 1, id: 'report' as ComplianceReportId, owner: 'session' as SessionId,
      createdAt: 1, updatedAt: 1, state: 'completed', rulesVersion: RULES_VERSION, model: 'fixture',
      products: [
        { id: 'missing' as ComplianceProductId, name: '缺表格结果', state: 'completed', assets: [copy], findings: [], coverage: [] },
        { id: 'pending' as ComplianceProductId, name: '等待人工选行', state: 'completed', assets: [copy],
          findings: [{ id: '1', ruleId: 'master-code', status: 'needs-evidence', summary: '未匹配', suggestion: '人工选择',
            evidence: { quote: '', location: '商品表格' } }],
          coverage: [] },
      ],
    }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(await exportComplianceExcel(report)).buffer)
    const summary = workbook.getWorksheet('商品汇总')
    expect(summary?.getCell('C2').text).toBe('部分未检测')
    expect(summary?.getCell('D2').text).toBe('部分内容未检测')
    expect(summary?.getCell('H2').value).toBe(1)
    expect(summary?.getCell('L2').text).toBe('未匹配或未取得表格依据')
    expect(summary?.getCell('C3').text).toBe('待核验')
    expect(summary?.getCell('H3').value).toBe(0)
    const unchecked = workbook.getWorksheet('未检测项')
    expect(unchecked?.getCell('A2').text).toBe('缺表格结果')
    expect(unchecked?.getCell('E2').text).toBe('master-source')
    expect(unchecked?.getCell('H2').text).toBe('商品表格核对结果缺失，未检测')
    expect(unchecked?.rowCount).toBe(2)
  })

})
