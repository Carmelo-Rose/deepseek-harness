/** Readable Excel projections of the current finance book. */
import ExcelJS from 'exceljs'
import { FinanceError, type Book, type Row } from './book.ts'
import type { Allocation } from './matching.ts'

type Column = { header: string; width: number; format?: 'money' | 'text' }
type Value = string | number | null

const receiptColumns: Column[] = [
  { header: '付款方', width: 24 }, { header: '收款方', width: 24 }, { header: '日期', width: 15, format: 'text' },
  { header: '金额', width: 18, format: 'money' }, { header: '银行', width: 22 },
  { header: '流水号', width: 28, format: 'text' }, { header: '备注', width: 36 },
]
const invoiceColumns: Column[] = [
  { header: '购买方', width: 24 }, { header: '销售方', width: 24 }, { header: '日期', width: 15, format: 'text' },
  { header: '价税合计', width: 18, format: 'money' }, { header: '票号', width: 28, format: 'text' },
  { header: '发票类型', width: 20 }, { header: '匹配状态', width: 18 },
]
const trackingColumns: Column[] = [
  { header: '付款方', width: 24 }, { header: '收款方', width: 24 }, { header: '日期', width: 15, format: 'text' },
  { header: '金额', width: 18, format: 'money' }, { header: '关联票号', width: 28, format: 'text' },
  { header: '分配', width: 36 }, { header: '已配', width: 18, format: 'money' },
  { header: '余额', width: 18, format: 'money' }, { header: '状态', width: 18 },
]

function addSheet(workbook: ExcelJS.Workbook, name: string, columns: readonly Column[]): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name)
  sheet.columns = columns.map(column => ({ header: column.header, width: column.width }))
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
  const header = sheet.getRow(1)
  header.height = 25
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF244562' } }
  header.alignment = { vertical: 'middle' }
  for (const [index, column] of columns.entries()) {
    if (column.format === 'money') sheet.getColumn(index + 1).numFmt = '#,##0.00'
    if (column.format === 'text') sheet.getColumn(index + 1).numFmt = '@'
  }
  return sheet
}

function addValues(sheet: ExcelJS.Worksheet, values: Value[]): void {
  const row = sheet.addRow(values)
  const lines = Math.max(1, ...values.map(value => typeof value === 'string' ? value.split('\n').length : 1))
  row.height = Math.max(20, lines * 16)
  row.alignment = { vertical: 'middle', wrapText: true }
  if (row.number % 2 === 0) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F5F8' } }
}

function visible(row: Row): boolean {
  return row.state !== 'void' && row.state !== 'merged'
}

function amount(row: Row): number | null {
  return row.state === 'active' ? row.cents / 100 : null
}

function status(row: Row, paid: number): string {
  if (row.state !== 'active') return '待确认'
  if (row.pendingMatch && paid < row.cents) return paid ? '部分匹配，待确认' : '待确认'
  if (paid === 0) return '未匹配'
  return paid < row.cents ? '部分匹配' : '已匹配'
}

function yuan(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}

/**
 * Export visible receipts, invoices and receipt-level allocations. Pending records have no monetary values.
 * @param book - Consistent snapshot of the finance book.
 * @returns XLSX bytes for the three worksheets.
 */
export async function exportWorkbook(book: Book): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  const receipts = addSheet(workbook, '回单明细', receiptColumns)
  const invoices = addSheet(workbook, '发票明细', invoiceColumns)
  const tracking = addSheet(workbook, '匹配跟踪', trackingColumns)
  const active = new Map(book.rows.filter(row => row.state === 'active').map(row => [row.id, row]))
  const links = new Map<string, Allocation[]>()
  const paid = new Map<string, number>()
  for (const link of book.links) {
    if (active.get(link.receiptId)?.kind !== 'receipt' || active.get(link.invoiceId)?.kind !== 'invoice') continue
    const receiptLinks = links.get(link.receiptId) ?? []
    receiptLinks.push(link)
    links.set(link.receiptId, receiptLinks)
    paid.set(link.receiptId, (paid.get(link.receiptId) ?? 0) + link.cents)
    paid.set(link.invoiceId, (paid.get(link.invoiceId) ?? 0) + link.cents)
  }

  for (const row of book.rows.filter(visible)) {
    const matched = paid.get(row.id) ?? 0
    if (row.kind === 'invoice') {
      addValues(invoices, [row.payer, row.payee, row.date, amount(row), row.number, row.invoiceType, status(row, matched)])
      continue
    }
    addValues(receipts, [row.payer, row.payee, row.date, amount(row), row.bank, row.number, row.note])
    const assigned = links.get(row.id) ?? []
    const numbers = assigned.map((link) => {
      const invoice = active.get(link.invoiceId)
      if (!invoice) throw new FinanceError('发票匹配记录不完整')
      return invoice.number
    })
    const details = assigned.map((link, index) => `${numbers[index]}：${yuan(link.cents)}`)
    addValues(tracking, [
      row.payer, row.payee, row.date, amount(row), numbers.join('\n'), details.join('\n'),
      row.state === 'active' ? matched / 100 : null,
      row.state === 'active' ? (row.cents - matched) / 100 : null,
      status(row, matched),
    ])
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer())
}
