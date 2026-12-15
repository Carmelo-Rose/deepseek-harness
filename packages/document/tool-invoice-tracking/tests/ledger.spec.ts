import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { access, link, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { LedgerError, registerEntry, type Entry } from '../src/ledger.ts'

let cwd: string
const receipt: Entry = { kind: 'receipt', payer: '甲公司', payee: '乙公司', date: '2026-12-13', amount: '001,234.50', note: '=备注文本' }
const invoice: Entry = { kind: 'invoice', buyer: '甲公司', seller: '乙公司', date: '2026-12-13', amount: '000.50', number: 'INV-0007' }

beforeEach(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'dsh-invoice-ledger-')))
})

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})

async function workbookAt(path: string): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(path)
  return workbook
}

describe('registerEntry', () => {
  it('creates the demo workbook for a receipt and preserves values as text', async () => {
    const result = await registerEntry(cwd, receipt)
    const workbook = await workbookAt(result.path)
    const sheet = workbook.getWorksheet('回单明细')

    expect(result).toEqual({ path: join(cwd, '发票跟踪演示.xlsx'), sheet: '回单明细', row: 2 })
    expect(workbook.worksheets.map(item => item.name)).toEqual(['回单明细', '发票明细'])
    expect(sheet?.getRow(2).values).toEqual([, '甲公司', '乙公司', '2026-12-13', '001,234.50', '=备注文本'])
    expect(sheet?.getCell('D2').numFmt).toBe('@')
    expect(sheet?.getCell('D2').type).not.toBe(ExcelJS.ValueType.Formula)
    expect(sheet?.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(sheet?.getCell('A1').fill).toMatchObject({ type: 'pattern', pattern: 'solid' })
    expect(sheet?.getColumn(5).width).toBe(36)
  })

  it('requires a receipt-created ledger before registering an invoice and preserves invoice text', async () => {
    const missingLedger = registerEntry(cwd, invoice)
    await expect(missingLedger).rejects.toThrow(LedgerError)
    await expect(missingLedger).rejects.toThrow('先登记一张回单')
    await expect(access(join(cwd, '发票跟踪演示.xlsx'))).rejects.toThrow()

    await registerEntry(cwd, receipt)
    const result = await registerEntry(cwd, invoice)
    const workbook = await workbookAt(result.path)
    const sheet = workbook.getWorksheet('发票明细')
    expect(workbook.getWorksheet('回单明细')?.getRow(2).values).toEqual([, '甲公司', '乙公司', '2026-12-13', '001,234.50', '=备注文本'])

    expect(result).toMatchObject({ sheet: '发票明细', row: 2 })
    expect(sheet?.getRow(2).values).toEqual([, '甲公司', '乙公司', '2026-12-13', '000.50', 'INV-0007'])
    expect(sheet?.getCell('E2').numFmt).toBe('@')
  })

  it('serializes concurrent writers without losing either row', async () => {
    const results = await Promise.all([
      registerEntry(cwd, receipt),
      registerEntry(cwd, { ...receipt, payer: '丙公司' }),
    ])
    const sheet = (await workbookAt(results[0].path)).getWorksheet('回单明细')

    expect(results.map(result => result.row).sort()).toEqual([2, 3])
    expect([sheet?.getCell('A2').value, sheet?.getCell('A3').value].sort()).toEqual(['丙公司', '甲公司'])
  })

  it('keeps an unrelated existing file unchanged', async () => {
    const path = join(cwd, '发票跟踪演示.xlsx')
    const original = Buffer.from('not an xlsx workbook')
    await writeFile(path, original)

    await expect(registerEntry(cwd, receipt)).rejects.toBeInstanceOf(LedgerError)
    expect(await readFile(path)).toEqual(original)
  })

  it('refuses a valid workbook whose sheet names are in the wrong order', async () => {
    const path = join(cwd, '发票跟踪演示.xlsx')
    const unrelated = new ExcelJS.Workbook()
    unrelated.addWorksheet('发票明细').addRow(['购买方', '销售方', '日期', '金额', '发票号码'])
    unrelated.addWorksheet('回单明细').addRow(['付款方', '收款方', '日期', '金额', '备注'])
    const original = Buffer.from(await unrelated.xlsx.writeBuffer())
    await writeFile(path, original)

    const wrongSheetOrder = registerEntry(cwd, receipt)
    await expect(wrongSheetOrder).rejects.toThrow(LedgerError)
    await expect(wrongSheetOrder).rejects.toThrow('名称或顺序')
    expect(await readFile(path)).toEqual(original)
  })

  it('refuses a hard-linked ledger before replacing it', async () => {
    const result = await registerEntry(cwd, receipt)
    const outside = join(cwd, 'linked-copy.xlsx')
    await link(result.path, outside)
    const original = await readFile(outside)

    const hardLinkedLedger = registerEntry(cwd, invoice)
    await expect(hardLinkedLedger).rejects.toThrow(LedgerError)
    await expect(hardLinkedLedger).rejects.toThrow('硬链接')
    expect(await readFile(outside)).toEqual(original)
  })

  it.skipIf(process.platform === 'win32')('refuses a symbolic-linked ledger without changing its target', async () => {
    const result = await registerEntry(cwd, receipt)
    const target = join(cwd, 'original.xlsx')
    const path = join(cwd, '发票跟踪演示.xlsx')
    await writeFile(target, await readFile(result.path))
    await rm(path)
    await symlink(target, path)
    const original = await readFile(target)

    const symbolicLinkedLedger = registerEntry(cwd, invoice)
    await expect(symbolicLinkedLedger).rejects.toThrow(LedgerError)
    await expect(symbolicLinkedLedger).rejects.toThrow('符号链接')
    expect(await readFile(target)).toEqual(original)
  })

  it('reports cancellation as a ledger error and leaves no workbook', async () => {
    const controller = new AbortController()
    controller.abort()

    const cancelledLedger = registerEntry(cwd, receipt, controller.signal)
    await expect(cancelledLedger).rejects.toThrow(LedgerError)
    await expect(cancelledLedger).rejects.toThrow('已取消')
    await expect(access(join(cwd, '发票跟踪演示.xlsx'))).rejects.toThrow()
  })
})
