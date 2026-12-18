import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { type Book, type Row } from '../src/book.ts'
import { exportWorkbook } from '../src/export.ts'

function row(id: string, kind: Row['kind'], cents: number, changes: Partial<Row> = {}): Row {
  return {
    id, kind, cents, payer: '甲公司', payee: '乙公司', date: '2026-12-01', number: id,
    bank: kind === 'receipt' ? '银行' : '', note: '', invoiceType: kind === 'invoice' ? '普通发票' : '',
    files: [], state: 'active', suspects: [], manual: false, ...changes,
  }
}

async function readWorkbook(book: Book): Promise<ExcelJS.Workbook> {
  const bytes = await exportWorkbook(book)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer)
  return workbook
}

describe('exportWorkbook', () => {
  it('exports the three sheets with numeric amounts, literal identifiers and receipt allocations', async () => {
    const book: Book = {
      revision: 1,
      rows: [
        row('r1', 'receipt', 10000, { number: '0000123', note: '=SUM(A1:A2)' }),
        row('i1', 'invoice', 6000, { number: '0000001' }),
        row('i2', 'invoice', 3000, { number: '0000002' }),
        row('r2', 'receipt', 2000, { state: 'incomplete' }),
        row('i3', 'invoice', 1000, { state: 'duplicate' }),
        row('r3', 'receipt', 100, { state: 'void' }),
        row('i4', 'invoice', 100, { state: 'merged' }),
      ],
      links: [
        { receiptId: 'r1', invoiceId: 'i1', cents: 6000 },
        { receiptId: 'r1', invoiceId: 'i2', cents: 3000 },
        { receiptId: 'r1', invoiceId: 'i3', cents: 1000 },
      ],
    }
    const workbook = await readWorkbook(book)
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['回单明细', '发票明细', '匹配跟踪'])
    const receipts = workbook.getWorksheet('回单明细')!
    const invoices = workbook.getWorksheet('发票明细')!
    const tracking = workbook.getWorksheet('匹配跟踪')!
    expect(receipts.rowCount).toBe(3)
    expect(invoices.rowCount).toBe(4)
    expect(tracking.rowCount).toBe(3)
    expect(receipts.getCell('D2').value).toBe(100)
    expect(receipts.getCell('D2').numFmt).toBe('#,##0.00')
    expect(receipts.getCell('F2').value).toBe('0000123')
    expect(receipts.getCell('F2').numFmt).toBe('@')
    expect(receipts.getCell('G2').value).toBe('=SUM(A1:A2)')
    expect(receipts.getCell('D3').value).toBeNull()
    expect(invoices.getCell('D2').value).toBe(60)
    expect(invoices.getCell('E2').value).toBe('0000001')
    expect(invoices.getCell('G2').value).toBe('已匹配')
    expect(invoices.getCell('G3').value).toBe('已匹配')
    expect(invoices.getCell('D4').value).toBeNull()
    expect(invoices.getCell('G4').value).toBe('待确认')
    expect(tracking.getCell('E2').value).toBe('0000001\n0000002')
    expect(tracking.getCell('F2').value).toBe('0000001：60.00\n0000002：30.00')
    expect(tracking.getCell('G2').value).toBe(90)
    expect(tracking.getCell('H2').value).toBe(10)
    expect(tracking.getCell('I2').value).toBe('部分匹配')
    expect(tracking.getCell('G3').value).toBeNull()
    expect(tracking.getCell('H3').value).toBeNull()
    expect(tracking.getCell('I3').value).toBe('待确认')
    expect(tracking.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
  })

  it('shows unmatched active invoices and receipts with their full balance', async () => {
    const workbook = await readWorkbook({
      revision: 0,
      rows: [row('r1', 'receipt', 123), row('i1', 'invoice', 456)],
      links: [],
    })
    const invoices = workbook.getWorksheet('发票明细')!
    const tracking = workbook.getWorksheet('匹配跟踪')!

    expect(invoices.getCell('G2').value).toBe('未匹配')
    expect(tracking.getCell('G2').value).toBe(0)
    expect(tracking.getCell('H2').value).toBe(1.23)
    expect(tracking.getCell('I2').value).toBe('未匹配')
  })
})
