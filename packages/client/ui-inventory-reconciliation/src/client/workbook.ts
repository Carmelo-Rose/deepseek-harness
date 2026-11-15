/** XLSX input and export for the fixed inventory workbook. */
import ExcelJS, { type Cell, type CellValue, type Row, type Worksheet } from 'exceljs'
import { InventoryWorkbookError, type InventoryRunResult } from './protocol.ts'
import { InventoryOverflowError, PROJECTS, reconcile, type InventoryRow, type Project, type Reconciliation } from './reconcile.ts'

const SOURCE_SHEETS = ['进货表', '出库表'] as const
const OPENING_SHEET = '期初库存'
const PRICE_SHEET = '单价表'
const DETAIL_SHEETS = ['往来明细', '待核差额', '库存结余'] as const
const DEBT_HEADERS = ['欠货方', '应收方', '条形码', '数量（件）']
const PRODUCT_CODE = '商品编码'
const UNIT_PRICE = '单价'
const PRODUCT_NAME = '商品名称'
const SPECIFICATION = '颜色及规格'
const PROJECT_NAMES = Object.fromEntries(PROJECTS.map(project => [project.id, project.name])) as Record<Project, string>
const QUANTITY_FORMAT = '#,##0'
const AMOUNT_FORMAT = '#,##0.00'
const AMOUNT_FIRST = 8
const AMOUNT_LAST = AMOUNT_FIRST + PROJECTS.length
const MATRIX_FILL = { quantity: 'FFE5EEF4', amount: 'FFE3F2EA' } as const
const TAB_COLOR = { overview: 'FF22845A', report: 'FF3576AA', review: 'FFD88A23', source: 'FF9AA5B1' } as const
type ProjectPair = `${Project}:${Project}`
type MoneyCell = number | ''
interface AmountColumns {
  baoluo: MoneyCell[]
  miniso: MoneyCell[]
  pierreCardin: MoneyCell[]
  it: MoneyCell[]
  markFairwhale: MoneyCell[]
}
type PriceByBarcode = ReadonlyMap<string, number | 'conflict'>
type PriceIssues = NonNullable<InventoryRunResult['pricingIssues']>
type DebtRow = readonly [debtor: string, creditor: string, barcode: string, quantity: number]
type BalanceRow = readonly [project: string, barcode: string, quantity: number]

/** Bounds for unpacking an input workbook and reading its source sheets. */
export interface WorkbookLimits {
  /** Maximum uncompressed archive bytes checked before XLSX parsing. */
  readonly maxExpandedBytes: number
  /** Maximum source row number, capped at 100,000 by the plugin configuration. */
  readonly maxRowsPerSheet: number
}

/**
 * Reconcile quantities with optional opening stock and price the results from the unit price sheet when present.
 * @param bytes - Complete XLSX bytes that have passed the archive size check.
 * @param limits - Workbook processing bounds.
 * @returns A fresh XLSX buffer, reconciliation totals, and price issue counts when pricing is active.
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
  const opening = source.getWorksheet(OPENING_SHEET)
  const priceSheet = source.getWorksheet(PRICE_SHEET)
  const stylesByBarcode = new Map<string, string>()
  const received = readInventory(receipts, limits.maxRowsPerSheet, stylesByBarcode)
  const shipped = readInventory(shipments, limits.maxRowsPerSheet, stylesByBarcode)
  const available = opening === undefined ? received : received.concat(readInventory(opening, limits.maxRowsPerSheet, stylesByBarcode))
  const prices = priceSheet === undefined ? undefined : readPrices(priceSheet, limits.maxRowsPerSheet)
  let result: Reconciliation
  try {
    result = reconcile(available, shipped)
  } catch (error) {
    /* v8 ignore next -- Validated inputs reach only checked quantity overflow in the pure calculation. */
    if (!(error instanceof InventoryOverflowError)) throw error
    throw new InventoryWorkbookError('overflow')
  }
  const output = new ExcelJS.Workbook()
  output.properties.date1904 = source.properties.date1904
  output.model = { ...output.model, themes: source.model.themes }
  output.views = [{ x: 0, y: 0, width: 12000, height: 24000, firstSheet: 0, activeTab: 0, visibility: 'visible' }]
  const pricingIssues = prices === undefined ? undefined : countPriceIssues(result, prices)
  writeReport(output, result, prices, pricingIssues)
  for (const sheet of [receipts, shipments, opening, priceSheet]) {
    if (sheet !== undefined) copySourceSheet(output, sheet)
  }
  const exported = new Uint8Array(await output.xlsx.writeBuffer())
  return { bytes: exported.buffer, summary: result.summary, ...(pricingIssues === undefined ? {} : { pricingIssues }) }
}

function readInventory(sheet: Worksheet, maxRows: number, stylesByBarcode: Map<string, string>): InventoryRow[] {
  if (sheet.rowCount > maxRows) throw new InventoryWorkbookError('tooLarge', sheet.name)
  const corrected = sheet.getCell('C1').value === SPECIFICATION
  const descriptors = corrected ? [SPECIFICATION, PRODUCT_NAME] : [PRODUCT_NAME, SPECIFICATION]
  const headers = ['款式编码', PRODUCT_CODE, ...descriptors, ...PROJECTS.map(project => project.header), '总计']
  headers.forEach((header, index) => { checkHeader(sheet.getCell(1, index + 1), header) })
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

function checkHeader(cell: Cell, header: string): void {
  if (cell.value !== header) throw new InventoryWorkbookError('invalidHeader', cell.worksheet.name, cell.address)
}

function readPrices(sheet: Worksheet, maxRows: number): PriceByBarcode {
  if (sheet.rowCount > maxRows) throw new InventoryWorkbookError('tooLarge', sheet.name)
  checkHeader(sheet.getCell('B1'), PRODUCT_CODE)
  checkHeader(sheet.getCell('E1'), UNIT_PRICE)
  const prices = new Map<string, number | 'conflict'>()
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const code = row.getCell('B')
    const value = row.getCell('E').value
    if (blank(code.value)) {
      if (!blank(value)) throw new InventoryWorkbookError('missingBarcode', sheet.name, code.address)
      return
    }
    const barcode = identifier(code)
    if (barcode === undefined) throw new InventoryWorkbookError('invalidBarcode', sheet.name, code.address)
    const price = typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value.trim()) ? Number(value) : value
    if (typeof price !== 'number' || price < 0 || !Number.isFinite(price * Number.MAX_SAFE_INTEGER)) return
    const previous = prices.get(barcode)
    prices.set(barcode, previous === undefined || previous === price ? price : 'conflict')
  })
  return prices
}

function countPriceIssues({ debts, shortages }: Reconciliation, prices: PriceByBarcode): PriceIssues {
  const barcodes = new Set<string>()
  for (const row of debts) barcodes.add(row.barcode)
  for (const row of shortages) barcodes.add(row.barcode)
  let missingCount = 0
  let conflictCount = 0
  for (const barcode of barcodes) {
    const price = prices.get(barcode)
    if (price === undefined) missingCount++
    if (price === 'conflict') conflictCount++
  }
  return { missingCount, conflictCount }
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
  target.properties.tabColor = { argb: TAB_COLOR.source }
  source.eachRow((row) => {
    row.eachCell((cell) => {
      // The model setter recreates merged cells without their individual styles.
      if (cell.isMerged && cell.address !== cell.master.address) target.getCell(cell.address).style = cell.style
    })
  })
}

function writeReport(workbook: ExcelJS.Workbook, result: Reconciliation, prices: PriceByBarcode | undefined,
  issues: PriceIssues | undefined): void {
  const [debtSheet, shortageSheet, surplusSheet] = DETAIL_SHEETS
  const debtRows = result.debts.map((debt): DebtRow =>
    [PROJECT_NAMES[debt.debtor], PROJECT_NAMES[debt.creditor], debt.barcode, debt.quantity])
  writeFinal(workbook.addWorksheet('最终', { properties: { tabColor: { argb: TAB_COLOR.overview } } }), result, debtRows, prices, issues)
  writeDetail(workbook.addWorksheet(debtSheet, { properties: { tabColor: { argb: TAB_COLOR.report } } }), DEBT_HEADERS, debtRows)
  writeDetail(workbook.addWorksheet(shortageSheet, { properties: { tabColor: { argb: TAB_COLOR.review } } }), ['项目', '条形码', '待核数量（件）'],
    result.shortages.map(row => [PROJECT_NAMES[row.project], row.barcode, row.quantity]), prices)
  writeDetail(workbook.addWorksheet(surplusSheet, { properties: { tabColor: { argb: TAB_COLOR.report } } }), ['项目', '条形码', '结余数量（件）'],
    result.surpluses.map(row => [PROJECT_NAMES[row.project], row.barcode, row.quantity]))
}

function writeFinal(sheet: Worksheet, { summary, debts }: Reconciliation, debtRows: readonly DebtRow[],
  prices: PriceByBarcode | undefined, issues: PriceIssues | undefined): void {
  const view = { state: 'normal' as const, showGridLines: false, tabSelected: true }
  sheet.views = [view]
  setReportColumns(sheet, [28, 19, 26, 19, 19, 19, 16, 16, 16, 16, 16, 16, 16])
  const title = sheet.addRow(['库存往来核对'])
  title.height = 30
  title.font = { bold: true, size: 18, color: { argb: 'FF163348' } }
  sheet.mergeCells('A1:M1')
  sheet.addRow(['按行看欠货方，按列看应收方。左侧为数量（件），右侧为金额（元）；缺价或单价冲突的金额留空。'])
  sheet.mergeCells('A2:M2')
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
  if (issues !== undefined && (issues.missingCount > 0 || issues.conflictCount > 0)) {
    const warning = sheet.addRow([`缺价商品 ${issues.missingCount} 个，单价冲突商品 ${issues.conflictCount} 个。请检查「单价表」。`])
    warning.font = { bold: true, color: { argb: 'FF862B14' } }
    warning.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE9D4' } }
    sheet.mergeCells('A6:M6')
  } else {
    sheet.addRow([])
  }

  const quantities = new Map<ProjectPair, number>()
  for (const { debtor, creditor, quantity } of debts) {
    const pair: ProjectPair = `${debtor}:${creditor}`
    quantities.set(pair, (quantities.get(pair) ?? 0) + quantity)
  }
  const quantityAt = (debtor: Project, creditor: Project): number => quantities.get(`${debtor}:${creditor}`) ?? 0
  const moneyAt = transferAmounts(debts, prices)
  const banner = sheet.addRow([])
  banner.height = 22
  banner.getCell(2).value = '数量（件）'
  banner.getCell(AMOUNT_FIRST).value = '金额（元）'
  sheet.mergeCells(banner.number, 2, banner.number, AMOUNT_FIRST - 1)
  sheet.mergeCells(banner.number, AMOUNT_FIRST, banner.number, AMOUNT_LAST)
  paintGroup(banner, 2, AMOUNT_FIRST - 1, MATRIX_FILL.quantity, 'FF163348')
  paintGroup(banner, AMOUNT_FIRST, AMOUNT_LAST, MATRIX_FILL.amount, 'FF163348')
  const names = PROJECTS.map(project => project.name)
  const matrixHeader = sheet.addRow(['欠货方 ↓ / 应收方 →', ...names, '应付合计', ...names, '应付合计'])
  styleHeader(matrixHeader)
  paintGroup(matrixHeader, AMOUNT_FIRST, AMOUNT_LAST, TAB_COLOR.overview, 'FFFFFFFF')
  // Rows after the column header: one per project, the total, a blank row, and the detail header.
  const dataStart = matrixHeader.number + PROJECTS.length + 4
  const dataEnd = dataStart + debtRows.length - 1
  const linked = dataEnd >= dataStart
  const columns = emptyAmountColumns()
  let bodyStart = 0
  let bodyEnd = 0
  for (const debtor of PROJECTS) {
    const owed = PROJECTS.map(creditor => quantityAt(debtor.id, creditor.id))
    const row = addMatrixRow(sheet, [debtor.name, ...owed, owed.reduce((total, quantity) => total + quantity, 0)])
    bodyStart = bodyStart === 0 ? row.number : bodyStart
    bodyEnd = row.number
    const line: MoneyCell[] = []
    for (const creditor of PROJECTS) {
      const amount = moneyAt(debtor.id, creditor.id)
      line.push(amount)
      columns[creditor.id].push(amount)
      const formula = linked ? pairFormula(debtor.name, creditor.name, dataStart, dataEnd) : undefined
      writeMoney(row.getCell(AMOUNT_FIRST + creditor.index), amount, formula)
    }
    const span = `${columnName(AMOUNT_FIRST)}${row.number}:${columnName(AMOUNT_LAST - 1)}${row.number}`
    writeMoney(row.getCell(AMOUNT_LAST), sumMoney(line), linked ? guardedSum(span) : undefined)
    row.getCell(AMOUNT_LAST).font = { bold: true }
  }
  const received = PROJECTS.map(creditor => PROJECTS.reduce((total, debtor) => total + quantityAt(debtor.id, creditor.id), 0))
  const totals = addMatrixRow(sheet, ['应收合计', ...received, summary.debtQuantity])
  totals.font = { bold: true }
  totals.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MATRIX_FILL.quantity } }
  const columnTotals: MoneyCell[] = []
  for (const creditor of PROJECTS) {
    const total = sumMoney(columns[creditor.id])
    columnTotals.push(total)
    const column = AMOUNT_FIRST + creditor.index
    const totalCell = totals.getCell(column)
    writeMoney(totalCell, total, linked ? guardedSum(`${columnName(column)}${bodyStart}:${columnName(column)}${bodyEnd}`) : undefined)
    totalCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MATRIX_FILL.amount } }
    totalCell.font = { bold: true }
  }
  const grandSpan = `${columnName(AMOUNT_FIRST)}${bodyStart}:${columnName(AMOUNT_LAST - 1)}${bodyEnd}`
  writeMoney(totals.getCell(AMOUNT_LAST), sumMoney(columnTotals), linked ? guardedSum(grandSpan) : undefined)
  totals.getCell(AMOUNT_LAST).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MATRIX_FILL.amount } }
  totals.getCell(AMOUNT_LAST).font = { bold: true }

  sheet.addRow([])
  const header = sheet.addRow([...DEBT_HEADERS, UNIT_PRICE, '金额'])
  styleHeader(header)
  for (const entry of debtRows) {
    const row = sheet.addRow([...entry])
    row.getCell(3).numFmt = '@'
    row.getCell(4).numFmt = QUANTITY_FORMAT
    if (prices !== undefined) writePrice(row, 4, entry[3], prices.get(entry[2]))
  }
  sheet.autoFilter = { from: { row: header.number, column: 1 }, to: { row: sheet.rowCount, column: header.cellCount } }
}

function emptyAmountColumns(): AmountColumns {
  return { baoluo: [], miniso: [], pierreCardin: [], it: [], markFairwhale: [] }
}

function transferAmounts(
  debts: Reconciliation['debts'],
  prices: PriceByBarcode | undefined,
): (debtor: Project, creditor: Project) => MoneyCell {
  const blank = new Set<ProjectPair>()
  const cents = new Map<ProjectPair, bigint>()
  for (const debt of debts) {
    const key: ProjectPair = `${debt.debtor}:${debt.creditor}`
    const price = prices?.get(debt.barcode)
    if (typeof price !== 'number') {
      blank.add(key)
      continue
    }
    cents.set(key, (cents.get(key) ?? 0n) + centsOf(roundedAmount(debt.quantity, price)))
  }
  return (debtor, creditor) => {
    const key: ProjectPair = `${debtor}:${creditor}`
    if (blank.has(key)) return ''
    return fromCents(cents.get(key) ?? 0n)
  }
}

function sumMoney(amounts: readonly MoneyCell[]): MoneyCell {
  let cents = 0n
  for (const amount of amounts) {
    if (amount === '') return ''
    cents += centsOf(amount)
  }
  return fromCents(cents)
}

function centsOf(amount: number): bigint {
  return BigInt(amount.toFixed(2).replace('.', ''))
}

function fromCents(cents: bigint): number {
  return Number(`${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`)
}

function columnName(column: number): string {
  return String.fromCharCode(64 + column)
}

// A blank detail amount stays blank here. SUMIFS would count that blank as zero.
function pairFormula(debtor: string, creditor: string, start: number, end: number): string {
  const owedBy = `$A$${start}:$A$${end}`
  const owedTo = `$B$${start}:$B$${end}`
  const amounts = `$F$${start}:$F$${end}`
  return `IF(COUNTIFS(${owedBy},"${debtor}",${owedTo},"${creditor}",${amounts},"")>0,"",SUMIFS(${amounts},${owedBy},"${debtor}",${owedTo},"${creditor}"))`
}

function guardedSum(range: string): string {
  return `IF(COUNTBLANK(${range})>0,"",SUM(${range}))`
}

function writeMoney(cell: Cell, amount: MoneyCell, formula: string | undefined): void {
  cell.numFmt = AMOUNT_FORMAT
  cell.alignment = { horizontal: 'center', vertical: 'middle' }
  cell.value = formula === undefined ? amount : { formula, result: amount }
}

function paintGroup(row: Row, start: number, end: number, fill: string, color: string): void {
  for (let column = start; column <= end; column += 1) {
    const cell = row.getCell(column)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } }
    cell.font = { bold: true, color: { argb: color } }
  }
}

function addMatrixRow(sheet: Worksheet, values: readonly (string | number)[]): Row {
  const row = sheet.addRow([...values])
  row.eachCell((cell, column) => { if (column > 1) cell.numFmt = QUANTITY_FORMAT })
  row.getCell(values.length).font = { bold: true }
  return row
}

function writeDetail(sheet: Worksheet, headers: readonly string[], entries: readonly (DebtRow | BalanceRow)[],
  prices?: PriceByBarcode): void {
  sheet.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }]
  const widths = headers.map((_, index) => index === headers.length - 2 ? 26 : 19)
  if (prices !== undefined) widths.push(19, 19)
  setReportColumns(sheet, widths)
  sheet.getColumn(headers.length - 1).numFmt = '@'
  sheet.getColumn(headers.length).numFmt = QUANTITY_FORMAT
  styleHeader(sheet.addRow(prices === undefined ? [...headers] : [...headers, UNIT_PRICE, '待核金额']))
  for (const entry of entries) {
    const row = sheet.addRow([...entry])
    if (prices !== undefined && entry.length === 3) writePrice(row, 3, entry[2], prices.get(entry[1]))
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: widths.length } }
}

function writePrice(row: Row, quantityColumn: number, quantity: number, price: number | 'conflict' | undefined): void {
  const quantityAddress = row.getCell(quantityColumn).address
  const priceCell = row.getCell(quantityColumn + 1)
  const amountCell = row.getCell(quantityColumn + 2)
  priceCell.numFmt = '#,##0.00#############'
  if (typeof price === 'number') priceCell.value = price
  amountCell.numFmt = AMOUNT_FORMAT
  amountCell.value = {
    formula: `IF(ISNUMBER(${priceCell.address}),ROUND(${quantityAddress}*${priceCell.address},2),"")`,
    result: typeof price === 'number' ? roundedAmount(quantity, price) : '',
  }
}

function roundedAmount(quantity: number, price: number): number {
  // Match Excel's cent rounding for decimal half-cent values in the cached result.
  const [decimal = '', exponent = '0'] = price.toString().split('e')
  const [whole = '', fraction = ''] = decimal.split('.')
  const product = BigInt(whole + fraction) * BigInt(quantity)
  const centExponent = Number(exponent) - fraction.length + 2
  if (centExponent >= 0) return Number(`${product}e${centExponent - 2}`)
  const divisor = 10n ** BigInt(-centExponent)
  return Number(`${(product + divisor / 2n) / divisor}e-2`)
}

function setReportColumns(sheet: Worksheet, widths: readonly number[]): void {
  sheet.columns = widths.map(width => ({ width, style: { alignment: { horizontal: 'center', vertical: 'middle' } } }))
}

function styleHeader(row: Row): void {
  row.height = 22
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245673' } }
}

/** File name of the workbook a user downloads before filling quantities. */
export const INVENTORY_TEMPLATE_FILENAME = '库存核对模板.xlsx'

const TEMPLATE_EXAMPLE_ROWS = [
  ['A001', '6900000000011', '冰丝防晒帽', '黑色/均码', 10, 0, 5, 0, 0, 15],
  ['A001', '6900000000028', '冰丝防晒帽', '白色/均码', 0, 8, 0, 0, 2, 10],
] as const

/**
 * Build the upload template: receipt rows are examples, the other sheets carry headers only.
 * @returns XLSX bytes for `库存核对模板.xlsx`.
 */
export async function inventoryTemplateBytes(): Promise<Uint8Array<ArrayBuffer>> {
  const book = new ExcelJS.Workbook()
  const headers = ['款式编码', PRODUCT_CODE, PRODUCT_NAME, SPECIFICATION, ...PROJECTS.map(project => project.header), '总计']
  const receipts = book.addWorksheet(SOURCE_SHEETS[0])
  receipts.addRow(headers)
  for (const row of TEMPLATE_EXAMPLE_ROWS) {
    const added = receipts.addRow([...row])
    added.getCell(2).value = row[1]
  }
  for (const name of [SOURCE_SHEETS[1], OPENING_SHEET]) book.addWorksheet(name).addRow(headers)
  const prices = book.addWorksheet(PRICE_SHEET)
  prices.getCell('B1').value = PRODUCT_CODE
  prices.getCell('E1').value = UNIT_PRICE
  return new Uint8Array(await book.xlsx.writeBuffer())
}

/** Download the template under its fixed file name. */
export async function downloadInventoryTemplate(): Promise<void> {
  if (typeof document === 'undefined') return
  const bytes = await inventoryTemplateBytes()
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  const link = document.createElement('a')
  link.href = url
  link.download = INVENTORY_TEMPLATE_FILENAME
  link.click()
  URL.revokeObjectURL(url)
}
