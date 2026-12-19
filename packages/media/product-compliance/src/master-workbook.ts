/** Read selected cells from the approved product workbook without loading embedded media. */
import { close, fstat, open } from 'node:fs'
import { stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { crc32 } from 'node:zlib'
import { posix } from 'node:path'
import { TextDecoder } from 'node:util'
import { SaxesParser } from 'saxes'
import { fromFd, type Entry, type ZipFile } from 'yauzl'

/** Resource limits for workbook directory and selected XML content. */
export interface MasterWorkbookLimits {
  readonly maxEntries: number
  readonly maxXmlBytes: number
  readonly maxRows: number
  readonly maxSharedStrings: number
  readonly maxCellCharacters: number
}

/** One workbook row, retaining its original values and Excel row number. */
export interface MasterWorkbookRow {
  readonly row: number
  readonly code: string
  readonly name: string
  readonly composition: string
  readonly size: string
  readonly approval: 'checked' | 'unchecked' | 'unknown'
}

/** The selected sheet and source metadata captured for one inspection. */
export interface MasterWorkbookSnapshot {
  readonly rows: readonly MasterWorkbookRow[]
  readonly size: number
  readonly mtimeMs: number
}

/** The workbook could not be safely read as a current product reference. */
export class MasterWorkbookError extends /* plain-error: package-local error class; no coded public contract. */ Error {}

function failure(message: string): MasterWorkbookError { return new MasterWorkbookError(message) }

async function openZip(fd: number): Promise<ZipFile> {
  return await new Promise((resolve, reject) => {
    fromFd(fd, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error !== null) reject(error)
      else resolve(zip)
    })
  })
}

async function directory(zip: ZipFile, limits: MasterWorkbookLimits, signal: AbortSignal): Promise<Map<string, Entry>> {
  return await new Promise((resolve, reject) => {
    const entries = new Map<string, Entry>()
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      if (error === undefined) resolve(entries)
      else reject(error)
    }
    const abort = (): void => { finish(signal.reason instanceof Error ? signal.reason : failure('商品表格读取已取消')) }
    signal.addEventListener('abort', abort, { once: true })
    zip.on('error', finish)
    zip.on('end', () => { finish() })
    zip.on('entry', (entry: Entry) => {
      if (settled) return
      if (entries.has(entry.fileName)) { finish(failure('商品表格包含重复的 ZIP 条目')); return }
      entries.set(entry.fileName, entry)
      if (entries.size > limits.maxEntries) { finish(failure('商品表格 ZIP 条目数量超限')); return }
      zip.readEntry()
    })
    if (signal.aborted) abort()
    else zip.readEntry()
  })
}

async function readXml(
  zip: ZipFile, entries: Map<string, Entry>, name: string, limits: MasterWorkbookLimits, signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  const entry = entries.get(name)
  if (entry === undefined) throw failure(`商品表格缺少 ${name}`)
  if (entry.uncompressedSize > limits.maxXmlBytes || entry.isEncrypted()) throw failure('商品表格 XML 超限或已加密')
  const stream = await new Promise<import('node:stream').Readable>((resolve, reject) => {
    zip.openReadStream(entry, (error, reader) => {
      if (error !== null) reject(error)
      else resolve(reader)
    })
  })
  const chunks: Buffer[] = []
  let length = 0
  let checksum = 0
  const abort = (): void => { stream.destroy(signal.reason instanceof Error ? signal.reason : failure('商品表格读取已取消')) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    for await (const chunk of stream) {
      signal.throwIfAborted()
      const raw: unknown = chunk
      if (!(raw instanceof Uint8Array)) throw failure('商品表格 XML 内容无效')
      const bytes = Buffer.from(raw)
      length += bytes.length
      checksum = crc32(bytes, checksum)
      if (length > limits.maxXmlBytes) throw failure('商品表格 XML 超过读取上限')
      chunks.push(bytes)
    }
  } finally {
    signal.removeEventListener('abort', abort)
    stream.destroy()
  }
  if (length !== entry.uncompressedSize || checksum !== entry.crc32) throw failure('商品表格 XML 校验失败')
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length))
  if (/<!DOCTYPE/i.test(xml)) throw failure('商品表格 XML 不允许文档类型声明')
  return xml
}

type Attrs = Record<string, string>
function xmlParser(xml: string, openTag: (name: string, attributes: Attrs) => void,
  closeTag: (name: string) => void, text: (value: string) => void): void {
  const parser = new SaxesParser({ xmlns: false })
  parser.on('opentag', (tag) => { openTag(tag.name, tag.attributes) })
  parser.on('closetag', (tag) => { closeTag(tag.name) })
  parser.on('text', text)
  parser.on('cdata', text)
  parser.write(xml).close()
}

function worksheetName(workbook: string, rels: string, sheetName: string): string {
  let id = ''
  xmlParser(workbook, (name, attr) => {
    if (name === 'sheet' && attr.name === sheetName) {
      if (id !== '') throw failure('商品表格包含重复工作表名称')
      id = attr['r:id'] ?? ''
    }
  }, () => {}, () => {})
  if (id === '') throw failure('商品表格缺少指定工作表')
  let target = ''
  xmlParser(rels, (name, attr) => {
    if (name === 'Relationship' && attr.Id === id) {
      if (target !== '' || attr.TargetMode === 'External' || !attr.Type?.endsWith('/worksheet')) throw failure('商品表格工作表引用无效')
      target = attr.Target ?? ''
    }
  }, () => {}, () => {})
  if (target === '') throw failure('商品表格工作表引用缺失')
  const result = target.startsWith('/') ? posix.normalize(target.slice(1)) : posix.normalize(posix.join('xl', target))
  if (!/^xl\/worksheets\/[^/]+\.xml$/u.test(result)) throw failure('商品表格工作表路径无效')
  return result
}

function sharedStrings(xml: string, limits: MasterWorkbookLimits): string[] {
  const values: string[] = []
  let inItem = false
  let inText = false
  let phonetic = false
  let value = ''
  xmlParser(xml, (name) => {
    if (name === 'si') { inItem = true; value = '' }
    else if (name === 'rPh') phonetic = true
    else if (name === 't' && inItem && !phonetic) inText = true
  }, (name) => {
    if (name === 't') inText = false
    else if (name === 'rPh') phonetic = false
    else if (name === 'si') {
      values.push(value)
      if (values.length > limits.maxSharedStrings) throw failure('商品表格共享字符串数量超限')
      inItem = false
    }
  }, (content) => {
    if (!inText) return
    value += content
    if (value.length > limits.maxCellCharacters) throw failure('商品表格单元格文字超限')
  })
  return values
}

function sheetRows(xml: string, strings: readonly string[], limits: MasterWorkbookLimits): MasterWorkbookRow[] {
  const required: Readonly<Record<string, string>> = { B: '运营可以上架', C: '名创货号', E: '聚水潭名称', F: '成分', J: '尺寸（不含须）' }
  const selected = new Set(Object.keys(required))
  const rows: MasterWorkbookRow[] = []
  let rowNumber = 0
  let rowValues: Record<string, string> = {}
  let column = ''
  let cellType = ''
  let cellText = ''
  let collecting = false
  let formula = false
  const header = { present: false }
  let rowCount = 0
  xmlParser(xml, (name, attr) => {
    if (name === 'row') {
      rowNumber = Number(attr.r)
      if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 1_048_576) throw failure('商品表格行号无效')
      rowValues = {}
      rowCount += 1
      if (rowCount > limits.maxRows + 1) throw failure('商品表格行数超限')
    } else if (name === 'c') {
      const match = /^([A-Z]+)([1-9][0-9]*)$/u.exec(attr.r ?? '')
      if (match === null || Number(match[2]) !== rowNumber) throw failure('商品表格单元格坐标无效')
      column = selected.has(match[1] ?? '') ? match[1] ?? '' : ''
      cellType = attr.t ?? 'n'; cellText = ''; formula = false
    } else if (column !== '' && (name === 'v' || name === 't')) collecting = true
    else if (column !== '' && name === 'f') formula = true
  }, (name) => {
    if (name === 'v' || name === 't') collecting = false
    else if (name === 'c' && column !== '') {
      if (formula) throw failure('商品表格目标字段含公式，请提供固定值')
      let value = cellText
      if (cellType === 's' && value !== '') {
        if (!/^\d+$/u.test(value) || strings[Number(value)] === undefined) throw failure('商品表格共享字符串索引无效')
        value = strings[Number(value)] ?? ''
      } else if (!['n', 's', 'str', 'inlineStr', 'b'].includes(cellType)) throw failure('商品表格目标字段类型不支持')
      if (cellType === 'n' && column === 'C' && value !== '') {
        const number = Number(value)
        if (!Number.isSafeInteger(number) || number < 0) throw failure('商品表格数值货号无效')
        value = String(number)
      }
      rowValues[column] = value.trim()
      column = ''
    } else if (name === 'row') {
      if (rowNumber === 1) {
        for (const [key, expected] of Object.entries(required)) if (rowValues[key] !== expected) throw failure(`商品表格缺少表头 ${expected}`)
        header.present = true
      } else if (rowValues.C !== undefined && rowValues.C !== '') {
        let approval: 'checked' | 'unchecked' | 'unknown'
        if (rowValues.B === '☑') approval = 'checked'
        else if (rowValues.B === '☐') approval = 'unchecked'
        else approval = 'unknown'
        rows.push({ row: rowNumber, code: rowValues.C, name: rowValues.E ?? '', composition: rowValues.F ?? '', size: rowValues.J ?? '', approval })
      }
    }
  }, (value) => {
    if (!collecting || column === '') return
    cellText += value
    if (cellText.length > limits.maxCellCharacters) throw failure('商品表格单元格文字超限')
  })
  if (!header.present) throw failure('商品表格缺少表头')
  return rows
}

/**
 * Read the authoritative sheet once without expanding workbook media.
 * @param path - Absolute workbook path.
 * @param sheetName - Exact worksheet name.
 * @param limits - Resource limits for this read.
 * @param signal - Cancellation for the caller's inspection.
 * @returns Rows and source metadata from a single, stable workbook file.
 */
export async function readMasterWorkbook(
  path: string, sheetName: string, limits: MasterWorkbookLimits, signal: AbortSignal,
): Promise<MasterWorkbookSnapshot> {
  signal.throwIfAborted()
  const fd = await promisify(open)(path, 'r')
  const fileStat = promisify(fstat)
  let zip: ZipFile | undefined
  try {
    const before = await fileStat(fd)
    zip = await openZip(fd)
    const entries = await directory(zip, limits, signal)
    const workbook = await readXml(zip, entries, 'xl/workbook.xml', limits, signal)
    const relationships = await readXml(zip, entries, 'xl/_rels/workbook.xml.rels', limits, signal)
    const sheet = worksheetName(workbook, relationships, sheetName)
    const shared = entries.has('xl/sharedStrings.xml') ? await readXml(zip, entries, 'xl/sharedStrings.xml', limits, signal) : ''
    const strings = shared === '' ? [] : sharedStrings(shared, limits)
    const sheetXml = await readXml(zip, entries, sheet, limits, signal)
    const rows = sheetRows(sheetXml, strings, limits)
    const after = await fileStat(fd)
    const current = await stat(path)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || before.dev !== current.dev || before.ino !== current.ino || after.size !== current.size || after.mtimeMs !== current.mtimeMs) {
      throw failure('商品表格在读取期间发生变化，请稍后重试')
    }
    return { rows, size: before.size, mtimeMs: before.mtimeMs }
  } finally {
    const opened = zip
    if (opened === undefined) await promisify(close)(fd)
    else await new Promise<void>((resolve) => { opened.once('close', resolve); opened.close() })
  }
}
