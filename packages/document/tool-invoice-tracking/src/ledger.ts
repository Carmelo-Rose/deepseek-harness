/** One-workbook demonstration ledger for receipts and invoices. */
import { constants, type Stats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

/** A receipt or invoice row; amounts and invoice numbers remain literal text. */
export type Entry =
  | { kind: 'receipt'; payer: string; payee: string; date: string; amount: string; note: string }
  | { kind: 'invoice'; buyer: string; seller: string; date: string; amount: string; number: string }

/** An actionable failure while validating or updating the demonstration ledger. */
export class LedgerError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param message - Action the caller can take to resolve the failure.
   * @param options - Original failure, when available.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'LedgerError'
  }
}

const LEDGER_NAME = '发票跟踪演示.xlsx'
const RECEIPT_SHEET = '回单明细'
const INVOICE_SHEET = '发票明细'
const RECEIPT_HEADERS = ['付款方', '收款方', '日期', '金额', '备注'] as const
const INVOICE_HEADERS = ['购买方', '销售方', '日期', '金额', '发票号码'] as const

type FileIdentity = {
  readonly dev: number
  readonly ino: number
  readonly size: number
  readonly mtimeMs: number
  readonly ctimeMs: number
}

function errorCode(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code
  return undefined
}

function identityOf(stats: Stats): FileIdentity {
  return { dev: stats.dev, ino: stats.ino, size: stats.size, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs }
}

function sameFile(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new LedgerError('操作已取消，账本未提交。', { cause: signal.reason })
}

/** Resolve the requested directory and refuse a linked or non-directory cwd. */
async function ledgerPath(cwd: string): Promise<string> {
  const requested = resolve(cwd)
  let requestedStats: Stats
  try {
    requestedStats = await lstat(requested)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') throw new LedgerError('工作目录不存在，请提供一个已存在的文件夹。', { cause: error })
    throw error
  }
  if (requestedStats.isSymbolicLink()) throw new LedgerError('工作目录是符号链接，请改用实际文件夹路径。')
  if (!requestedStats.isDirectory()) throw new LedgerError('工作目录不是文件夹，请提供有效的工作目录。')
  return join(await realpath(requested), LEDGER_NAME)
}

/** Return the current regular, single-link ledger file identity, or undefined when absent. */
async function inspectLedger(path: string): Promise<FileIdentity | undefined> {
  let stats: Stats
  try {
    stats = await lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
  if (stats.isSymbolicLink()) throw new LedgerError('账本文件是符号链接，已拒绝写入；请检查该文件后重试。')
  if (!stats.isFile()) throw new LedgerError('账本路径不是普通文件，请移走冲突项后重试。')
  if (stats.nlink !== 1) throw new LedgerError('账本文件有多个硬链接，已拒绝覆盖；请保留单独的账本文件后重试。')
  return identityOf(stats)
}

/** Open the inspected file without following a final-component symlink and verify its path still names it. */
async function readLedger(path: string, expected: FileIdentity): Promise<Uint8Array> {
  const flags = process.platform === 'win32' ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW
  const handle = await open(path, flags)
  try {
    const opened = await handle.stat()
    const current = await lstat(path)
    if (!opened.isFile() || opened.nlink !== 1 || current.isSymbolicLink() || !current.isFile() || current.nlink !== 1
      || !sameFile(expected, identityOf(opened)) || !sameFile(expected, identityOf(current))) {
      throw new LedgerError('账本在读取时发生变化或变成了链接，已停止写入；请检查后重试。')
    }
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

function styleSheet(sheet: ExcelJS.Worksheet, widths: readonly number[]): void {
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.columns = widths.map(width => ({ width }))
  for (let column = 1; column <= widths.length; column += 1) {
    const cell = sheet.getCell(1, column)
    cell.font = { bold: true, color: { argb: 'FF243447' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } }
  }
}

function createSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  headers: readonly string[],
  widths: readonly number[],
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name)
  sheet.addRow([...headers])
  styleSheet(sheet, widths)
  return sheet
}

function sheetHasHeaders(sheet: ExcelJS.Worksheet, headers: readonly string[]): boolean {
  return headers.every((header, index) => sheet.getCell(1, index + 1).value === header)
}

function validateLedgerSheets(workbook: ExcelJS.Workbook): void {
  const receipt = workbook.getWorksheet(RECEIPT_SHEET)
  const invoice = workbook.getWorksheet(INVOICE_SHEET)
  if (workbook.worksheets.length !== 2 || workbook.worksheets[0]?.name !== RECEIPT_SHEET
    || workbook.worksheets[1]?.name !== INVOICE_SHEET || receipt === undefined || invoice === undefined) {
    throw new LedgerError('现有文件的工作表名称或顺序与演示账本不符，已保留原文件；请检查后重试。')
  }
  if (!sheetHasHeaders(receipt, RECEIPT_HEADERS)) {
    throw new LedgerError('回单明细表头与账本格式不符，请恢复正确表头后重试。')
  }
  if (!sheetHasHeaders(invoice, INVOICE_HEADERS)) {
    throw new LedgerError('发票明细表头与账本格式不符，请恢复正确表头后重试。')
  }
}

function entryCells(entry: Entry): readonly string[] {
  switch (entry.kind) {
    case 'receipt': return [entry.payer, entry.payee, entry.date, entry.amount, entry.note]
    case 'invoice': return [entry.buyer, entry.seller, entry.date, entry.amount, entry.number]
  }
}

function targetSheet(entry: Entry): { readonly name: string; readonly headers: readonly string[] } {
  switch (entry.kind) {
    case 'receipt': return { name: RECEIPT_SHEET, headers: RECEIPT_HEADERS }
    case 'invoice': return { name: INVOICE_SHEET, headers: INVOICE_HEADERS }
  }
}

function assertExpectedLedger(current: FileIdentity | undefined, original: FileIdentity | undefined): void {
  if (original === undefined) {
    if (current !== undefined) throw new LedgerError('账本文件在写入前已被其他程序创建，已保留原文件；请重试。')
    return
  }
  if (current === undefined || !sameFile(original, current)) {
    throw new LedgerError('账本在更新期间被其他程序修改，已停止覆盖；请重新读取后重试。')
  }
}

/**
 * Add one row to the fixed demo workbook in `cwd` under a cross-process lock.
 * A receipt creates the workbook; an invoice requires a ledger created by a receipt.
 * @param cwd - Existing working directory that will contain the workbook.
 * @param entry - Receipt or invoice values to preserve as text.
 * @param signal - Optional cancellation signal, checked before committing the new workbook.
 * @returns Absolute workbook path, worksheet name, and inserted row number.
 */
export async function registerEntry(
  cwd: string,
  entry: Entry,
  signal?: AbortSignal,
): Promise<{ path: string; sheet: string; row: number }> {
  throwIfCancelled(signal)
  let path: string
  try {
    path = await ledgerPath(cwd)
  } catch (error) {
    if (error instanceof LedgerError) throw error
    throw new LedgerError('无法访问工作目录，请检查目录权限后重试。', { cause: error })
  }

  try {
    return await withFileLock(path, async () => {
      throwIfCancelled(signal)
      const original = await inspectLedger(path)
      if (original === undefined && entry.kind === 'invoice') {
        throw new LedgerError('未找到发票跟踪演示.xlsx。请切回登记回单时的工作区，或先登记一张回单。')
      }

      const workbook = new ExcelJS.Workbook()
      if (original === undefined) {
        createSheet(workbook, RECEIPT_SHEET, RECEIPT_HEADERS, [20, 20, 16, 20, 36])
        createSheet(workbook, INVOICE_SHEET, INVOICE_HEADERS, [20, 20, 16, 20, 24])
      } else {
        try {
          const bytes = await readLedger(path, original)
          await workbook.xlsx.load(Uint8Array.from(bytes).buffer)
        } catch (error) {
          if (error instanceof LedgerError) throw error
          throw new LedgerError('现有账本无法读取或不是有效的 XLSX 文件，请检查文件后重试。', { cause: error })
        }
        validateLedgerSheets(workbook)
      }

      const selected = targetSheet(entry)
      const sheet = workbook.getWorksheet(selected.name)
      if (sheet === undefined || !sheetHasHeaders(sheet, selected.headers)) {
        throw new LedgerError('账本工作表格式不正确，请检查表头后重试。')
      }
      const row = sheet.addRow([...entryCells(entry)])
      for (let column = 1; column <= selected.headers.length; column += 1) {
        sheet.getCell(row.number, column).numFmt = '@'
      }

      const content = Buffer.from(await workbook.xlsx.writeBuffer())
      throwIfCancelled(signal)
      const current = await inspectLedger(path)
      assertExpectedLedger(current, original)
      throwIfCancelled(signal)
      await writeFileAtomic(path, content, { mode: 0o600 })
      return { path, sheet: selected.name, row: row.number }
    }, { ...(signal === undefined ? {} : { signal }) })
  } catch (error) {
    if (error instanceof LedgerError) throw error
    if (signal?.aborted) throw new LedgerError('操作已取消，账本未提交。', { cause: error })
    if (errorCode(error) === 'ELOOP' || errorCode(error) === 'EMLINK') {
      throw new LedgerError('账本路径指向链接或链接数异常，已拒绝写入；请检查文件后重试。', { cause: error })
    }
    if (typeof error === 'object' && error !== null && 'message' in error
      && typeof error.message === 'string' && error.message.includes('timed out waiting for the writer lock')) {
      throw new LedgerError('账本正被另一个任务占用，请稍后重试。', { cause: error })
    }
    throw new LedgerError('账本写入失败，请确认工作目录可写、文件未被占用后重试。', { cause: error })
  }
}
