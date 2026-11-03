/** XLSX input and export for the fixed inventory workbook. */
import ExcelJS, { type Cell, type CellValue, type Row, type Worksheet } from 'exceljs'
import { InventoryWorkbookError, type InventoryRunResult } from './protocol.ts'
import { InventoryOverflowError, PROJECTS, reconcile, type InventoryRow, type Reconciliation } from './reconcile.ts'

const SOURCE_SHEETS = ['进货表', '出库表'] as const
const HEADERS = ['款式编码', '商品编码', '商品名称', '颜色及规格', ...PROJECTS.map(project => project.header), '总计']
const PROJECT_NAMES = new Map(PROJECTS.map(project => [project.id, project.name]))
type FinalEntry = readonly [project: string | undefined, barcode: string, quantity: number]

/** Bounds for unpacking an input workbook and reading its source sheets. */
export interface WorkbookLimits {
  /** Maximum uncompressed archive bytes checked before XLSX parsing. */
  readonly maxExpandedBytes: number
  /** Maximum source row number, capped at 100,000 by the plugin configuration. */
  readonly maxRowsPerSheet: number
}

/**
 * Read the fixed source sheets, reconcile their quantities and build a new three-sheet workbook.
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
  for (const sheet of [receipts, shipments]) copySourceSheet(output, sheet)
  writeFinal(output.addWorksheet('最终'), result)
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
  const modelForImport = { ...model, mergeCells: model.merges }
  target.model = modelForImport
  source.eachRow((row) => {
    row.eachCell((cell) => {
      // The model setter recreates merged cells without their individual styles.
      if (cell.isMerged && cell.address !== cell.master.address) target.getCell(cell.address).style = cell.style
    })
  })
}

function writeFinal(sheet: Worksheet, result: Reconciliation): void {
  // Each source row accounts for at most five report rows, including both views of debts.
  // The source row cap keeps the report within Excel's row limit even with section headings.
  sheet.columns = [{ width: 32 }, { width: 26 }, { width: 16 }]
  sheet.getColumn(2).numFmt = '@'
  sheet.getColumn(3).numFmt = '#,##0'
  const title = sheet.addRow(['库存往来核对'])
  title.font = { bold: true, size: 16 }
  sheet.addRow(['往来笔数', null, result.summary.debtCount])
  sheet.addRow(['往来件数', null, result.summary.debtQuantity])
  sheet.addRow(['待核差额（件）', null, result.summary.shortageQuantity])
  sheet.addRow([])
  for (const project of PROJECTS) {
    const payables = result.debts.filter(debt => debt.debtor === project.id)
      .map((debt): FinalEntry => [PROJECT_NAMES.get(debt.creditor), debt.barcode, debt.quantity])
    const receivables = result.debts.filter(debt => debt.creditor === project.id)
      .map((debt): FinalEntry => [PROJECT_NAMES.get(debt.debtor), debt.barcode, debt.quantity])
    addSection(sheet, `${project.name}欠其他项目`, '对方项目', payables)
    addSection(sheet, `其他项目欠${project.name}`, '对方项目', receivables)
  }
  addSection(sheet, '待核差额', '项目', result.shortages.map(row => [PROJECT_NAMES.get(row.project), row.barcode, row.quantity]))
  addSection(sheet, '库存结余', '项目', result.surpluses.map(row => [PROJECT_NAMES.get(row.project), row.barcode, row.quantity]))
}

function addSection(sheet: Worksheet, title: string, projectHeader: string, entries: readonly FinalEntry[]): void {
  sheet.addRow([title]).font = { bold: true }
  const header = sheet.addRow([projectHeader, '条形码', '数量'])
  header.font = { bold: true, color: { argb: 'FF163348' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5EEF4' } }
  if (entries.length === 0) sheet.addRow(['无记录'])
  for (const entry of entries) sheet.addRow([...entry])
  sheet.addRow([])
}
