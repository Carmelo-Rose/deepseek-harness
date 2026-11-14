/** Round-trip fixtures for the inventory workbook template. */
import ExcelJS, { type Cell, type CellValue, type Row, type Worksheet } from 'exceljs'
import { describe, expect, test } from 'vitest'
import { INVENTORY_TEMPLATE_FILENAME, inventoryTemplateBytes, reconcileWorkbook } from '../src/client/workbook.ts'

const limits = { maxExpandedBytes: 1_000_000, maxRowsPerSheet: 100 }
const headers = ['款式编码', '商品编码', '商品名称', '颜色及规格', '1.包罗', '2.名创', '3.皮尔卡丹', '4.IT', '5.马克华菲', '总计']
const correctedHeaders = [...headers.slice(0, 2), '颜色及规格', '商品名称', ...headers.slice(4)]
const priceHeaders = ['款号', '商品编码', '颜色及规格', '商品名称', '单价']

function template(hiddenFirst = false, quantityHeaders = headers) {
  const workbook = new ExcelJS.Workbook()
  if (hiddenFirst) workbook.addWorksheet('子账号', { state: 'hidden' }).getCell('A1').value = '无关数据'
  const shipments = workbook.addWorksheet('出库表')
  const receipts = workbook.addWorksheet('进货表')
  receipts.addRow(quantityHeaders)
  shipments.addRow(quantityHeaders)
  return { workbook, receipts, shipments }
}

async function workbookBytes(workbook: ExcelJS.Workbook): Promise<ArrayBuffer> {
  return new Uint8Array(await workbook.xlsx.writeBuffer()).buffer
}

async function load(bytes: ArrayBuffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes)
  return workbook
}

function sheet(workbook: ExcelJS.Workbook, name: string): Worksheet {
  const match = workbook.getWorksheet(name)
  if (match === undefined) throw new Error(`Missing fixture sheet ${name}`)
  return match
}

/** ExcelJS reads and writes `tabSelected` on sheet views but omits it from `WorksheetView`. */
type SheetView = Worksheet['views'][number] & { tabSelected?: boolean }

function viewOf(sheet: Worksheet, index = 0): SheetView {
  return sheet.views[index] ?? {}
}

function rowValues(row: Row): CellValue[] {
  const cells: CellValue[] = []
  row.eachCell((cell) => { cells.push(cell.value) })
  return cells
}

function sheetValues(sheet: Worksheet): CellValue[][] {
  const rows: CellValue[][] = []
  sheet.eachRow((row) => { rows.push(rowValues(row)) })
  return rows
}

function cached(cell: Cell): CellValue {
  const value = cell.value
  if (typeof value === 'object' && value !== null && 'formula' in value) return cell.result ?? ''
  return value
}

describe('inventory workbook', () => {
  test('opens on the direction matrix and exports one filterable detail row per debt', async () => {
    const { workbook, receipts, shipments } = template(true)
    workbook.properties.date1904 = true
    receipts.addRows([
      ['A', 101, '商品甲', '白', 187, 63],
      ['B', '0102', '商品乙', '红', 250, 200, 10],
      ['C', '0103', '商品丙', '咖', null, 48],
      ['D', '0104', '商品丁', '粉', 20],
      ['E', '0105', '商品戊', '白', null, null, null, 10],
      ['F', '0106', '商品己', '蓝', null, null, null, null, 5],
    ])
    shipments.addRows([
      ['A', '101', '商品甲', '白', 200, 40, 10],
      ['B', 102, '商品乙', '红', 200, 250],
      ['C', '0103', '商品丙', '咖', null, 48],
      ['D', '0104', '商品丁', '粉', null, 20],
      ['E', '0105', '商品戊', '白', null, null, null, 5, 5],
      ['F', '0106', '商品己', '蓝', null, null, null, null, 5],
    ])
    shipments.getCell('B3').numFmt = '0000'
    receipts.getCell('J2').value = { formula: 'SUM(E2:I2)', result: 250 }
    receipts.getCell('J3').value = { formula: 'SUM(E3:I3)-460', result: 0 }
    receipts.getCell('B2').font = { bold: true, color: { theme: 1 } }
    receipts.getCell('B2').alignment = { horizontal: 'left', vertical: 'top' }
    receipts.getCell('I2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } }
    receipts.getColumn(2).width = 27
    receipts.getRow(2).height = 22
    const sourceView = { state: 'frozen' as const, ySplit: 1, showGridLines: false, tabSelected: true }
    receipts.views = [sourceView]
    receipts.mergeCellsWithoutStyle('C9:D9')
    receipts.getCell('C9').value = '原始附注'
    receipts.getCell('D9').font = { italic: true }
    const sourceDate = new Date('2026-01-02T00:00:00.000Z')
    receipts.getCell('K9').value = sourceDate
    workbook.addWorksheet('最终').getCell('A1').value = '旧结果'

    const input = await workbookBytes(workbook)
    const before = new Uint8Array(input.slice(0))
    const result = await reconcileWorkbook(input, limits)
    expect(result.summary).toEqual({ debtCount: 5, debtQuantity: 98, shortageQuantity: 0 })
    expect(result.pricingIssues).toBeUndefined()
    expect(new Uint8Array(input)).toEqual(before)
    const exported = await load(result.bytes)
    expect(exported.worksheets.map(s => [s.id, s.name])).toEqual([
      [1, '最终'], [2, '往来明细'], [3, '待核差额'], [4, '库存结余'], [5, '进货表'], [6, '出库表'],
    ])
    expect(exported.views[0]).toMatchObject({ activeTab: 0, firstSheet: 0 })
    expect(exported.properties.date1904).toBe(true)
    const copy = sheet(exported, '进货表')
    expect(copy.getRow(2).values).toEqual((await load(input)).getWorksheet('进货表')?.getRow(2).values)
    expect(copy.getCell('J3').formula).toBe('SUM(E3:I3)-460')
    expect(copy.getCell('J3').result).toBe(0)
    expect(copy.getCell('I2').fill).toMatchObject({ fgColor: { argb: 'FFFF0000' } })
    expect(copy.getCell('B2').font).toMatchObject({ bold: true, color: { theme: 1 } })
    expect(copy.getCell('B2').alignment).toEqual({ horizontal: 'left', vertical: 'top' })
    expect(copy.getColumn(2).width).toBe(27)
    expect(copy.getRow(2).height).toBe(22)
    expect(copy.views[0]).toMatchObject({ state: 'frozen', ySplit: 1, showGridLines: false })
    expect(viewOf(copy).tabSelected).not.toBe(true)
    expect(copy.getCell('D9').master.address).toBe('C9')
    expect(copy.getCell('D9').font.italic).toBe(true)
    expect(copy.getCell('K9').value).toEqual(sourceDate)
    expect(sheet(exported, '出库表').getCell('B3').numFmt).toBe('0000')

    const final = sheet(exported, '最终')
    expect(final.views[0]).toMatchObject({ state: 'normal', showGridLines: false })
    expect(rowValues(final.getRow(3))).toEqual(['往来笔数', '往来件数', '待核差额（件）'])
    expect(rowValues(final.getRow(4))).toEqual([5, 98, 0])
    expect(rowValues(final.getRow(5))).toEqual([
      { formula: 'HYPERLINK("#\'往来明细\'!A1","查看往来明细")', result: '查看往来明细' },
      { formula: 'HYPERLINK("#\'待核差额\'!A1","查看待核差额")', result: '查看待核差额' },
      { formula: 'HYPERLINK("#\'库存结余\'!A1","查看库存结余")', result: '查看库存结余' },
    ])
    expect(final.getCell('A2').value).toBe('按行看欠货方，按列看应收方。左侧为数量（件），右侧为金额（元）；缺价或单价冲突的金额留空。')
    expect(final.getCell('M1').master.address).toBe('A1')
    expect(final.getCell('B7').value).toBe('数量（件）')
    expect(final.getCell('H7').value).toBe('金额（元）')
    expect(final.getCell('G7').master.address).toBe('B7')
    expect(final.getCell('M7').master.address).toBe('H7')
    expect(final.getCell('B8').fill).toMatchObject({ fgColor: { argb: 'FF245673' } })
    expect(final.getCell('H8').fill).toMatchObject({ fgColor: { argb: 'FF22845A' } })
    expect([8, 9, 10, 11, 12, 13, 14].map(row => [1, 2, 3, 4, 5, 6, 7].map(column => final.getCell(row, column).value))).toEqual([
      ['欠货方 ↓ / 应收方 →', '包罗', '名创', '皮尔卡丹', 'IT', '马克华菲', '应付合计'],
      ['包罗', 0, 13, 0, 0, 0, 13],
      ['名创', 70, 0, 0, 0, 0, 70],
      ['皮尔卡丹', 0, 10, 0, 0, 0, 10],
      ['IT', 0, 0, 0, 0, 0, 0],
      ['马克华菲', 0, 0, 0, 5, 0, 5],
      ['应收合计', 70, 23, 0, 5, 0, 98],
    ])
    expect([9, 10, 11, 12, 13, 14].map(row => [8, 9, 10, 11, 12, 13].map(column => cached(final.getCell(row, column))))).toEqual([
      [0, '', 0, 0, 0, ''],
      ['', 0, 0, 0, 0, ''],
      [0, '', 0, 0, 0, ''],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, '', 0, ''],
      ['', '', 0, '', 0, ''],
    ])
    const pairFormula: unknown = expect.stringContaining('COUNTIFS($A$17:$A$21')
    expect(final.getCell('I9').value).toMatchObject({ formula: pairFormula })
    expect(final.getCell('H9').numFmt).toBe('#,##0.00')
    expect(final.getCell('B9').numFmt).toBe('#,##0')

    const debts = sheet(exported, '往来明细')
    const shortages = sheet(exported, '待核差额')
    const surpluses = sheet(exported, '库存结余')
    expect(sheetValues(debts)).toEqual([
      ['欠货方', '应收方', '条形码', '数量（件）'],
      ['包罗', '名创', '101', 13],
      ['皮尔卡丹', '名创', '101', 10],
      ['名创', '包罗', '0102', 50],
      ['名创', '包罗', '0104', 20],
      ['马克华菲', 'IT', '0105', 5],
    ])
    expect(rowValues(final.getRow(16))).toEqual(['欠货方', '应收方', '条形码', '数量（件）', '单价', '金额'])
    expect(Array.from({ length: 5 }, (_, index) => rowValues(final.getRow(index + 17)))).toEqual(sheetValues(debts).slice(1))
    for (let row = 17; row <= 21; row++) {
      expect(final.getCell(row, 3).numFmt).toBe('@')
      expect(final.getCell(row, 4).numFmt).toBe('#,##0')
      expect(final.getCell(row, 5).value).toBeNull()
      expect(final.getCell(row, 6).value).toBeNull()
    }
    expect(final.autoFilter).toBe('A16:F21')
    expect(sheetValues(shortages)).toEqual([['项目', '条形码', '待核数量（件）']])
    expect(sheetValues(surpluses)).toEqual([['项目', '条形码', '结余数量（件）'], ['皮尔卡丹', '0102', 10]])
    expect([debts.autoFilter, shortages.autoFilter, surpluses.autoFilter]).toEqual(['A1:D6', 'A1:C1', 'A1:C2'])
    for (const detail of [debts, shortages, surpluses]) {
      expect(detail.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    }
    for (const report of [final, debts, shortages, surpluses]) {
      report.eachRow((row) => {
        row.eachCell((cell) => {
          expect(cell.alignment).toMatchObject({ horizontal: 'center', vertical: 'middle' })
        })
      })
    }
    expect(debts.getCell('C4').numFmt).toBe('@')
    expect(surpluses.getCell('B2').numFmt).toBe('@')
  })

  test('sums priced transfers and leaves an incomplete pair blank', async () => {
    const { workbook, receipts, shipments } = template()
    receipts.addRows([
      ['A', '0001', null, null, 2],
      ['A', '0006', null, null, 1],
      ['B', '0002', null, null, null, 4],
      ['B', '0005', null, null, null, 1],
      ['D', '0007', null, null, null, null, null, 2],
      ['C', '0003', null, null, 1],
      ['E', '0008', null, null, null, null, null, 1],
    ])
    shipments.addRows([
      ['A', '0001', null, null, null, 2],
      ['A', '0006', null, null, null, 1],
      ['B', '0002', null, null, 4],
      ['B', '0005', null, null, 1],
      ['D', '0007', null, null, 2],
      ['C', '0003', null, null, null, null, 1],
      ['E', '0008', null, null, null, null, null, null, 1],
    ])
    const prices = workbook.addWorksheet('单价表')
    prices.addRows([
      priceHeaders,
      [null, '0001', null, null, 10.5],
      [null, '0006', null, null, 1.005],
      [null, '0002', null, null, 3],
      [null, '0007', null, null, 5],
      [null, '0008', null, null, 0],
    ])
    const exported = await load((await reconcileWorkbook(await workbookBytes(workbook), limits)).bytes)
    const final = sheet(exported, '最终')
    expect([9, 10, 11, 12, 13, 14].map(row => [8, 9, 10, 11, 12, 13].map(column => cached(final.getCell(row, column))))).toEqual([
      [0, '', 0, 10, 0, ''],
      [22.01, 0, 0, 0, 0, 22.01],
      ['', 0, 0, 0, 0, ''],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      ['', '', 0, 10, 0, ''],
    ])
    expect(final.getCell('M14').fill).toMatchObject({ fgColor: { argb: 'FFE3F2EA' } })
    expect(final.getCell('G14').fill).toMatchObject({ fgColor: { argb: 'FFE5EEF4' } })
  })

  test('uses opening stock and prices from the corrected template', async () => {
    const { workbook, receipts, shipments } = template(false, correctedHeaders)
    const opening = workbook.addWorksheet('期初库存')
    opening.addRows([correctedHeaders, ['A', '0001', '白', '商品甲', 1], ['E', '0005', '蓝', '商品戊', 4]])
    const prices = workbook.addWorksheet('单价表')
    prices.addRows([
      priceHeaders,
      ['D', '0004', null, null, 0],
      ['A', '0001', null, null, 12.5],
      ['A', '0001', null, null, '12.50'],
      ['C', '0003', null, null, 5],
      ['C', '0003', null, null, 6],
      ['C', '0003', null, null, 5],
      ['F', '0006', null, null, 20],
    ])
    receipts.addRows([
      ['A', '0001', '白', '商品甲', 2],
      ['B', '0002', null, null, 1, 1],
      ['C', '0003', null, null, 3],
      ['D', '0004', null, null, 1],
    ])
    shipments.addRows([
      ['A', 1, '白', '商品甲', null, 3],
      ['B', '0002', null, null, null, null, 3],
      ['C', '0003', null, null, null, 3],
      ['D', '0004', null, null, null, 1],
      ['E', '0005', null, null, 4],
      ['F', '0006', null, null, null, null, 3],
    ])
    shipments.getCell('B2').numFmt = '0000'
    const result = await reconcileWorkbook(await workbookBytes(workbook), limits)
    expect(result.summary).toEqual({ debtCount: 5, debtQuantity: 9, shortageQuantity: 4 })
    expect(result.pricingIssues).toEqual({ missingCount: 1, conflictCount: 1 })
    const exported = await load(result.bytes)
    expect(exported.worksheets.map(source => source.name).slice(-4)).toEqual(['进货表', '出库表', '期初库存', '单价表'])
    expect(exported.worksheets.map(source => source.properties.tabColor?.argb)).toEqual([
      'FF22845A', 'FF3576AA', 'FFD88A23', 'FF3576AA', 'FF9AA5B1', 'FF9AA5B1', 'FF9AA5B1', 'FF9AA5B1',
    ])
    expect(sheetValues(sheet(exported, '期初库存'))).toEqual(sheetValues(opening))
    expect(sheetValues(sheet(exported, '单价表'))).toEqual(sheetValues(prices))
    expect(rowValues(sheet(exported, '进货表').getRow(1))).toEqual(correctedHeaders)
    expect(rowValues(sheet(exported, '出库表').getRow(1))).toEqual(correctedHeaders)

    const final = sheet(exported, '最终')
    expect(final.getCell('A6').value).toEqual(expect.stringContaining('缺价'))
    expect(final.getCell('A6').value).toEqual(expect.stringContaining('冲突'))
    expect(final.getCell('G14').value).toBe(9)
    expect(final.getCell('C17').value).toBe('0001')
    expect(final.getCell('E17').value).toBe(12.5)
    // Vitest types `expect.stringMatching` as `any`; the annotated local keeps it out of the assertion.
    const expectedFormula: unknown = expect.stringMatching(/D17\*E17/u)
    expect(final.getCell('F17').value).toMatchObject({ formula: expectedFormula, result: 37.5 })
    for (const row of [18, 19, 20]) {
      expect(final.getCell(row, 5).value).toBeNull()
      expect(final.getCell(row, 6).text).toBe('')
    }
    expect(final.getCell('E21').value).toBe(0)
    expect(final.getCell('F21').result).toBe(0)
    const shortages = sheet(exported, '待核差额')
    expect(rowValues(shortages.getRow(1))).toEqual(['项目', '条形码', '待核数量（件）', '单价', '待核金额'])
    expect(shortages.getCell('B2').value).toBe('0002')
    expect(shortages.getCell('D2').value).toBeNull()
    expect(shortages.getCell('E2').text).toBe('')
    expect(rowValues(shortages.getRow(3)).slice(0, 4)).toEqual(['皮尔卡丹', '0006', 3, 20])
    expect(shortages.getCell('E3').result).toBe(60)
  })

  test('uses opening stock with legacy movement sheets and no price sheet', async () => {
    const { workbook, shipments } = template()
    const opening = workbook.addWorksheet('期初库存')
    opening.addRows([headers, ['A', '0001', null, null, 5]])
    shipments.addRow(['A', '0001', null, null, 3])
    const result = await reconcileWorkbook(await workbookBytes(workbook), limits)
    expect(result.summary).toEqual({ debtCount: 0, debtQuantity: 0, shortageQuantity: 0 })
    expect(result.pricingIssues).toBeUndefined()
    const exported = await load(result.bytes)
    expect(rowValues(sheet(exported, '库存结余').getRow(2))).toEqual(['包罗', '0001', 2])
  })

  test('reports a misplaced price column in the unit-price sheet', async () => {
    const { workbook } = template()
    workbook.addWorksheet('单价表').addRow([...priceHeaders.slice(0, 4), '金额'])
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({
      code: 'invalidHeader', sheet: '单价表', cell: 'E1',
    })
  })

  test('exports shortages by project and barcode, including stock present on only one side', async () => {
    const { workbook, receipts, shipments } = template()
    receipts.addRows([['A', '0001', null, null, '2'], [null, '0001', null, null, 3], ['C', '0003', null, null, 1]])
    shipments.addRows([['A', '0001', null, null, null, 8], ['B', '0002', null, null, null, null, 4]])
    const result = await reconcileWorkbook(await workbookBytes(workbook), limits)
    expect(result.summary).toEqual({ debtCount: 1, debtQuantity: 5, shortageQuantity: 7 })
    const exported = await load(result.bytes)
    expect(rowValues(sheet(exported, '最终').getRow(4))).toEqual([1, 5, 7])
    const shortages = sheet(exported, '待核差额')
    expect(sheetValues(shortages)).toEqual([['项目', '条形码', '待核数量（件）'], ['名创', '0001', 3], ['皮尔卡丹', '0002', 4]])
    expect(shortages.autoFilter).toBe('A1:C3')
    expect(shortages.getCell('B2').numFmt).toBe('@')
    expect(sheetValues(sheet(exported, '库存结余'))).toEqual([['项目', '条形码', '结余数量（件）'], ['包罗', '0003', 1]])
  })

  test('keeps zero totals and header-only details when every project balances', async () => {
    const { workbook, receipts, shipments } = template()
    receipts.addRow(['A', '001', null, null, 1])
    shipments.addRow(['A', '001', null, null, 1])
    const result = await reconcileWorkbook(await workbookBytes(workbook), limits)
    const exported = await load(result.bytes)
    const final = sheet(exported, '最终')
    expect(rowValues(final.getRow(4))).toEqual([0, 0, 0])
    expect(rowValues(final.getRow(14))).toEqual(['应收合计', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(final.getCell('H9').value).toBe(0)
    expect(final.rowCount).toBe(16)
    expect(rowValues(final.getRow(16))).toEqual(['欠货方', '应收方', '条形码', '数量（件）', '单价', '金额'])
    expect(['往来明细', '待核差额', '库存结余'].map(name => sheet(exported, name).rowCount)).toEqual([1, 1, 1])
  })

  test.each([
    { code: 'invalidHeader', cell: 'E1', value: 'wrong header' },
    { code: 'missingBarcode', cell: 'B2', value: null },
    { code: 'invalidBarcode', cell: 'B2', value: 1.5 },
    { code: 'invalidQuantity', cell: 'E2', value: -1 },
    { code: 'invalidQuantity', cell: 'E2', value: '1.2' },
    { code: 'invalidQuantity', cell: 'E2', value: { formula: '2', result: 2 } },
    { code: 'conflictingStyle', cell: 'A2', value: 'C' },
    { code: 'unsupportedWorkbook', cell: 'A2', value: 1.5 },
  ])('reports $code at $cell in the source', async ({ code, cell, value }) => {
    const { workbook, receipts, shipments } = template()
    receipts.addRow(['A', '001', null, null, 1])
    shipments.addRow(['A', '001', null, null, 1])
    shipments.getCell(cell).value = value
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({ code, sheet: '出库表', cell })
  })

  test('rejects a source sheet exceeding the row bound', async () => {
    const { workbook, receipts } = template()
    receipts.getCell('B101').value = '01234'
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({ code: 'tooLarge', sheet: '进货表' })
  })

  test.each(['进货表', '出库表'])('rejects a workbook without %s', async (name) => {
    const { workbook } = template()
    workbook.removeWorksheet(sheet(workbook, name).id)
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({ code: 'missingSheet', sheet: name })
  })

  test('rejects a file without readable XLSX content', async () => {
    const bytes = new TextEncoder().encode('invalid xlsx').buffer
    await expect(reconcileWorkbook(bytes, limits)).rejects.toMatchObject({ code: 'invalidWorkbook' })
  })

  test('reports overflow instead of exporting an inexact sum', async () => {
    const { workbook, receipts } = template()
    receipts.addRows([['A', '001', null, null, Number.MAX_SAFE_INTEGER], ['A', '001', null, null, 1]])
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({ code: 'overflow' })
  })

  test('rejects an image on an inventory sheet before a copy would lose it', async () => {
    const { workbook, receipts } = template()
    const image = workbook.addImage({
      extension: 'png',
      base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
    })
    receipts.addImage(image, 'A4:B5')
    await expect(reconcileWorkbook(await workbookBytes(workbook), limits)).rejects.toMatchObject({
      code: 'unsupportedWorkbook', sheet: '进货表',
    })
  })

  test('builds an upload template the checker accepts', async () => {
    expect(INVENTORY_TEMPLATE_FILENAME).toBe('库存核对模板.xlsx')
    const bytes = await inventoryTemplateBytes()
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    await expect(reconcileWorkbook(copy, limits)).resolves.toEqual(expect.objectContaining({
      summary: expect.objectContaining({ debtCount: expect.any(Number) }),
    }))
    const book = await load(copy)
    expect(rowValues(sheet(book, '进货表').getRow(1))).toEqual(headers)
    expect(sheet(book, '进货表').getCell('B2').value).toBe('6900000000011')
    expect(rowValues(sheet(book, '出库表').getRow(1))).toEqual(headers)
    expect(rowValues(sheet(book, '期初库存').getRow(1))).toEqual(headers)
    const prices = sheet(book, '单价表')
    expect(prices.getCell('A1').value).toBeNull()
    expect(prices.getCell('B1').value).toBe('商品编码')
    expect(prices.getCell('E1').value).toBe('单价')
    expect(book.getWorksheet('往来明细')).toBeUndefined()
  })
})
