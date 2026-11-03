/** XLSX input and export for the fixed inventory workbook. */
import ExcelJS, { type Cell, type CellValue, type Row, type Worksheet } from 'exceljs'
import { InventoryWorkbookError, type InventoryRunResult } from './protocol.ts'
import { InventoryOverflowError, PROJECTS, reconcile, type InventoryRow, type Project, type Reconciliation } from './reconcile.ts'

const SOURCE_SHEETS = ['进货表', '出库表'] as const
const DETAIL_SHEETS = ['往来明细', '待核差额', '库存结余'] as const
const HEADERS = ['款式编码', '商品编码', '商品名称', '颜色及规格', ...PROJECTS.map(project => project.header), '总计']
const PROJECT_NAMES = Object.fromEntries(PROJECTS.map(project => [project.id, project.name])) as Record<Project, string>
const QUANTITY_FORMAT = '#,##0'
type ProjectPair = `${Project}:${Project}`

/** Bounds for unpacking an input workbook and reading its source sheets. */
export interface WorkbookLimits {
  /** Maximum uncompressed archive bytes checked before XLSX parsing. */
  readonly maxExpandedBytes: number
  /** Maximum source row number, capped at 100,000 by the plugin configuration. */
  readonly maxRowsPerSheet: number
}

/**
 * Read and reconcile the fixed source sheets, then export them alongside the overview and detail sheets.
 * @param bytes - Complete XLSX bytes that have passed the archive size check.
 * @param limits - Workbook processing bounds.
 * @returns A fresh XLSX buffer and the totals counted once per debt.
 * @throws InventoryWorkbookError for expected input or export failures.
 */
export async function reconcileWorkbook(bytes: ArrayBuffer, limits: WorkbookLimits): Promise<InventoryRunResult> {
  const source = new ExcelJS.Workbook()
  try {
    await source.xlsx.load(bytes)
  } catch {
    throw new InventoryWorkbookError('invalidWorkbook')
  }
  const [receipts, shipments] = SOURCE_SHEETS.map(name => source.getWorksheet(name))
  if (receipts === undefined) throw new InventoryWorkbookError('missingSheet', SOURCE_SHEETS[0])
  if (shipments === undefined) throw new InventoryWorkbookError('missingSheet', SOURCE_SHEETS[1])
  const stylesByBarcode = new Map<string, string>()
  const received = readInventory(receipts, limits.maxRowsPerSheet, stylesByBarcode)
  const shipped = readInventory(shipments, limits.maxRowsPerSheet, stylesByBarcode)
  let result: Reconciliation
  try {
    result = reconcile(received, shipped)
  } catch (error) {
    /* v8 ignore next -- Validated inputs reach only checked quantity overflow in the pure calculation. */
    if (!(error instanceof InventoryOverflowError)) throw error
    throw new InventoryWorkbookError('overflow')
  }
  const output = new ExcelJS.Workbook()
  output.properties.date1904 = source.properties.date1904
  output.model = { ...output.model, themes: source.model.themes }
  output.views = [{ x: 0, y: 0, width: 12000, height: 24000, firstSheet: 0, activeTab: 0, visibility: 'visible' }]
  writeReport(output, result)
  for (const sheet of [receipts, shipments]) copySourceSheet(output, sheet)
  const exported = new Uint8Array(await output.xlsx.writeBuffer())
  return { bytes: exported.buffer, summary: result.summary }
}

function readInventory(sheet: Worksheet, maxRows: number, stylesByBarcode: Map<string, string>): InventoryRow[] {
  if (sheet.rowCount > maxRows) throw new InventoryWorkbookError('tooLarge', sheet.name)
  HEADERS.forEach((header, index) => {
    const cell = sheet.getCell(1, index + 1)
    if (cell.value !== header) throw new InventoryWorkbookError('invalidHeader', sheet.name, cell.address)
  })
  const rows: InventoryRow[] = []
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const barcodeCell = row.getCell('B')
    if (blank(barcodeCell.value)) {
      if (PROJECTS.some((_, index) => !blank(row.getCell(index + 5).value))) {
        throw new InventoryWorkbookError('missingBarcode', sheet.name, barcodeCell.address)
      }
      return
    }
    const barcode = identifier(barcodeCell)
    if (barcode === undefined) throw new InventoryWorkbookError('invalidBarcode', sheet.name, barcodeCell.address)
    checkStyle(row, barcode, stylesByBarcode)
    const quantities: InventoryRow['quantities'] = [
      quantity(row.getCell('E')), quantity(row.getCell('F')), quantity(row.getCell('G')),
      quantity(row.getCell('H')), quantity(row.getCell('I')),
    ]
    rows.push({ barcode, quantities })
  })
  return rows
}

function blank(value: CellValue): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '')
}

function identifier(cell: Cell): string | undefined {
  const value = cell.value
  if (typeof value === 'string') return value.trim()
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= 1e15) return undefined
  const padding = /^0+$/u.test(cell.numFmt) ? cell.numFmt.length : 0
  return String(value).padStart(padding, '0')
}

function checkStyle(row: Row, barcode: string, stylesByBarcode: Map<string, string>): void {
  const cell = row.getCell('A')
  if (blank(cell.value)) return
  const style = identifier(cell)
  if (style === undefined) throw new InventoryWorkbookError('unsupportedWorkbook', row.worksheet.name, cell.address)
  const previous = stylesByBarcode.get(barcode)
  if (previous !== undefined && previous !== style) {
    throw new InventoryWorkbookError('conflictingStyle', row.worksheet.name, cell.address)
  }
  stylesByBarcode.set(barcode, style)
}

function quantity(cell: Cell): number {
  const value = cell.value
  if (blank(value)) return 0
  const number = typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : value
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) {
    throw new InventoryWorkbookError('invalidQuantity', cell.worksheet.name, cell.address)
  }
  return number
}

function copySourceSheet(output: ExcelJS.Workbook, source: Worksheet): void {
  const model = source.model
  if (model.media.length !== 0) throw new InventoryWorkbookError('unsupportedWorkbook', source.name)
  const target = output.addWorksheet(source.name, { state: source.state })
  // ExcelJS exposes merge ranges under `merges`, but its model setter reads `mergeCells`.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- ExcelJS types views as required but returns null without sheetViews.
  const views = (model.views ?? []).map(view => ({ ...view, tabSelected: false }))
  const modelForImport = { ...model, mergeCells: model.merges, views }
  target.model = modelForImport
  source.eachRow((row) => {
    row.eachCell((cell) => {
      // The model setter recreates merged cells without their individual styles.
      if (cell.isMerged && cell.address !== cell.master.address) target.getCell(cell.address).style = cell.style
    })
  })
}

function writeReport(workbook: ExcelJS.Workbook, result: Reconciliation): void {
  const [debtSheet, shortageSheet, surplusSheet] = DETAIL_SHEETS
  writeFinal(workbook.addWorksheet('最终'), result)
  writeDetail(workbook.addWorksheet(debtSheet), ['欠货方', '应收方', '条形码', '数量（件）'],
    result.debts.map(debt => [PROJECT_NAMES[debt.debtor], PROJECT_NAMES[debt.creditor], debt.barcode, debt.quantity]))
  writeDetail(workbook.addWorksheet(shortageSheet), ['项目', '条形码', '待核数量（件）'],
    result.shortages.map(row => [PROJECT_NAMES[row.project], row.barcode, row.quantity]))
  writeDetail(workbook.addWorksheet(surplusSheet), ['项目', '条形码', '结余数量（件）'],
    result.surpluses.map(row => [PROJECT_NAMES[row.project], row.barcode, row.quantity]))
}

function writeFinal(sheet: Worksheet, { summary, debts }: Reconciliation): void {
  const view = { state: 'normal' as const, showGridLines: false, tabSelected: true }
  sheet.views = [view]
  setReportColumns(sheet, [28, ...PROJECTS.map(() => 19), 16])
  const title = sheet.addRow(['库存往来核对'])
  title.height = 30
  title.font = { bold: true, size: 18, color: { argb: 'FF163348' } }
  sheet.mergeCells('A1:G1')
  sheet.addRow(['按行看欠货方，按列看应收方，交叉格为欠货数量（件）。'])
  sheet.mergeCells('A2:G2')
  styleHeader(sheet.addRow(['往来笔数', '往来件数', '待核差额（件）']))
  const figures = sheet.addRow([summary.debtCount, summary.debtQuantity, summary.shortageQuantity])
  figures.font = { bold: true, size: 14 }
  figures.eachCell((cell) => { cell.numFmt = QUANTITY_FORMAT })
  if (summary.shortageQuantity > 0) {
    const shortage = figures.getCell(3)
    shortage.font = { bold: true, size: 14, color: { argb: 'FF862B14' } }
    shortage.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE9D4' } }
  }
  const links = sheet.addRow(DETAIL_SHEETS.map(name => ({
    formula: `HYPERLINK("#'${name}'!A1","查看${name}")`,
    result: `查看${name}`,
  })))
  links.font = { color: { argb: 'FF1D5F91' }, underline: true }
  sheet.addRow([])

  const quantities = new Map<ProjectPair, number>()
  for (const { debtor, creditor, quantity } of debts) {
    const pair: ProjectPair = `${debtor}:${creditor}`
    quantities.set(pair, (quantities.get(pair) ?? 0) + quantity)
  }
  const quantityAt = (debtor: Project, creditor: Project): number => quantities.get(`${debtor}:${creditor}`) ?? 0
  styleHeader(sheet.addRow(['欠货方 ↓ / 应收方 →', ...PROJECTS.map(project => project.name), '应付合计']))
  for (const debtor of PROJECTS) {
    const owed = PROJECTS.map(creditor => quantityAt(debtor.id, creditor.id))
    addMatrixRow(sheet, [debtor.name, ...owed, owed.reduce((total, quantity) => total + quantity, 0)])
  }
  const received = PROJECTS.map(creditor => PROJECTS.reduce((total, debtor) => total + quantityAt(debtor.id, creditor.id), 0))
  const totals = addMatrixRow(sheet, ['应收合计', ...received, summary.debtQuantity])
  totals.font = { bold: true }
  totals.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5EEF4' } }
}

function addMatrixRow(sheet: Worksheet, values: readonly (string | number)[]): Row {
  const row = sheet.addRow([...values])
  row.eachCell((cell, column) => { if (column > 1) cell.numFmt = QUANTITY_FORMAT })
  row.getCell(values.length).font = { bold: true }
  return row
}

function writeDetail(sheet: Worksheet, headers: readonly string[], entries: readonly (readonly (string | number)[])[]): void {
  sheet.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }]
  setReportColumns(sheet, headers.map((_, index) => index === headers.length - 2 ? 26 : 19))
  sheet.getColumn(headers.length - 1).numFmt = '@'
  sheet.getColumn(headers.length).numFmt = QUANTITY_FORMAT
  styleHeader(sheet.addRow([...headers]))
  for (const entry of entries) sheet.addRow([...entry])
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: headers.length } }
}

function setReportColumns(sheet: Worksheet, widths: readonly number[]): void {
  sheet.columns = widths.map(width => ({ width, style: { alignment: { horizontal: 'center', vertical: 'middle' } } }))
}

function styleHeader(row: Row): void {
  row.height = 22
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245673' } }
}
