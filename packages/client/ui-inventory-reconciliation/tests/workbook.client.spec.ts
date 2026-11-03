/** Round-trip fixtures for the inventory workbook template. */
import ExcelJS, { type Worksheet } from 'exceljs'
import { describe, expect, test } from 'vitest'
import { reconcileWorkbook } from '../src/client/workbook.ts'

const limits = { maxExpandedBytes: 1_000_000, maxRowsPerSheet: 100 }
const headers = ['款式编码', '商品编码', '商品名称', '颜色及规格', '1.包罗', '2.名创', '3.皮尔卡丹', '4.IT', '5.马克华菲', '总计']

function template(hiddenFirst = false) {
  const workbook = new ExcelJS.Workbook()
  if (hiddenFirst) workbook.addWorksheet('子账号', { state: 'hidden' }).getCell('A1').value = '无关数据'
  const shipments = workbook.addWorksheet('出库表')
  const receipts = workbook.addWorksheet('进货表')
  receipts.addRow(headers)
  shipments.addRow(headers)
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

function sections(output: Worksheet) {
  const rows = output.getRows(6, output.rowCount - 5) ?? []
  const groups = new Map<string, [string, string, number][]>()
  let entries: [string, string, number][] | undefined
  for (const row of rows) {
    const project = row.getCell('A').value
    const barcode = row.getCell('B').value
    const quantity = row.getCell('C').value
    if (typeof project !== 'string' || project === '无记录' || barcode === '条形码') continue
    if (barcode === null && quantity === null) {
      entries = []
      groups.set(project, entries)
    } else if (typeof barcode === 'string' && typeof quantity === 'number') entries?.push([project, barcode, quantity])
  }
  return groups
}

describe('inventory workbook', () => {
  test('exports both source sheets and the ten views, counting each matching debt once', async () => {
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
    receipts.getCell('I2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } }
    receipts.getColumn(2).width = 27
    receipts.getRow(2).height = 22
    receipts.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }]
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
    expect(new Uint8Array(input)).toEqual(before)
    const exported = await load(result.bytes)
    expect(exported.worksheets.map(s => [s.id, s.name])).toEqual([[1, '进货表'], [2, '出库表'], [3, '最终']])
    expect(exported.properties.date1904).toBe(true)
    const copy = sheet(exported, '进货表')
    expect(copy.getRow(2).values).toEqual((await load(input)).getWorksheet('进货表')?.getRow(2).values)
    expect(copy.getCell('J3').formula).toBe('SUM(E3:I3)-460')
    expect(copy.getCell('J3').result).toBe(0)
    expect(copy.getCell('I2').fill).toMatchObject({ fgColor: { argb: 'FFFF0000' } })
    expect(copy.getCell('B2').font).toMatchObject({ bold: true, color: { theme: 1 } })
    expect(copy.getColumn(2).width).toBe(27)
    expect(copy.getRow(2).height).toBe(22)
    expect(copy.views[0]).toMatchObject({ state: 'frozen', ySplit: 1, showGridLines: false })
    expect(copy.getCell('D9').master.address).toBe('C9')
    expect(copy.getCell('D9').font.italic).toBe(true)
    expect(copy.getCell('K9').value).toEqual(sourceDate)
    expect(sheet(exported, '出库表').getCell('B3').numFmt).toBe('0000')

    const final = sheet(exported, '最终')
    const groups = sections(final)
    expect([final.getCell('C2').value, final.getCell('C3').value, final.getCell('C4').value]).toEqual([5, 98, 0])
    expect([...groups.keys()]).toEqual([
      '包罗欠其他项目', '其他项目欠包罗', '名创欠其他项目', '其他项目欠名创',
      '皮尔卡丹欠其他项目', '其他项目欠皮尔卡丹', 'IT欠其他项目', '其他项目欠IT',
      '马克华菲欠其他项目', '其他项目欠马克华菲', '待核差额', '库存结余',
    ])
    expect(groups.get('包罗欠其他项目')).toEqual([['名创', '101', 13]])
    expect(groups.get('其他项目欠包罗')).toEqual([['名创', '0102', 50], ['名创', '0104', 20]])
    expect(groups.get('其他项目欠名创')).toEqual([['包罗', '101', 13], ['皮尔卡丹', '101', 10]])
    expect(groups.get('其他项目欠IT')).toEqual([['马克华菲', '0105', 5]])
    expect(groups.get('待核差额')).toEqual([])
    expect(groups.get('库存结余')).toEqual([['皮尔卡丹', '0102', 10]])
  })

  test('exports shortages by project and barcode, including stock present on only one side', async () => {
    const { workbook, receipts, shipments } = template()
    receipts.addRows([['A', '0001', null, null, '2'], [null, '0001', null, null, 3], ['C', '0003', null, null, 1]])
    shipments.addRows([['A', '0001', null, null, null, 8], ['B', '0002', null, null, null, null, 4]])
    const result = await reconcileWorkbook(await workbookBytes(workbook), limits)
    expect(result.summary).toEqual({ debtCount: 1, debtQuantity: 5, shortageQuantity: 7 })
    const groups = sections(sheet(await load(result.bytes), '最终'))
    expect(groups.get('待核差额')).toEqual([['名创', '0001', 3], ['皮尔卡丹', '0002', 4]])
    expect(groups.get('库存结余')).toEqual([['包罗', '0003', 1]])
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
})
