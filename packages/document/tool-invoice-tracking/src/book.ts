/** Shared finance records. All amounts in storage and allocations are integer fen. */
import { randomUUID } from 'node:crypto'
import { duplicates, matchEntries, type Allocation, type MatchEntry } from './matching.ts'

/** A pending row is visible to operators but never contributes to matched totals. */
export interface Row extends MatchEntry {
  note: string
  invoiceType: string
  files: string[]
  state: 'active' | 'incomplete' | 'duplicate' | 'void' | 'merged'
  suspects: string[]
  manual: boolean
  pendingMatch?: boolean
}

/** One consistent database snapshot, including the revision shown to the reviewer. */
export interface Book {
  revision: number
  rows: Row[]
  links: Allocation[]
}

/** Explicit validation errors safe to display to finance users. */
export class FinanceError extends /* plain-error: package-local error class; no coded public contract. */ Error {}

/** Convert a currency string without floating point rounding.
 * @param value - CNY amount copied from a receipt or tax-inclusive total.
 * @returns Positive integer fen, or zero for an unresolved field.
 */
export function money(value: string): number {
  const match = /^(?:CNY|人民币|[¥￥])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?元?$/iu.exec(value.replaceAll(/\s/gu, ''))
  if (!match) return 0
  const n = Number((match[1] ?? '').replaceAll(',', '') + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

/** Normalize a bank transaction date or invoice date for filtering.
 * @param value - Date with optional local receipt time.
 * @returns ISO date or empty string for an invalid date.
 */
export function calendar(value: string): string {
  const parts = /^(\d{4})[-年/.](\d{1,2})[-月/.](\d{1,2})日?(?:[ T]\d\d?:\d\d(?::\d\d)?)?$/.exec(value.trim())
  if (!parts) return ''
  const day = [parts[1], (parts[2] ?? '').padStart(2, '0'), (parts[3] ?? '').padStart(2, '0')].join('-')
  const parsed = new Date(day)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day) ? day : ''
}

/** Extracted fields shared by new uploads and confirmed corrections. */
export type Fields = Pick<Row, 'payer' | 'payee' | 'number' | 'bank' | 'note' | 'invoiceType'> & { date: string; amount: string }

/** Create a normalized record without assigning it to any payment.
 * @param kind - Source document type.
 * @param data - Human-readable fields; absent values stay unresolved.
 * @param files - Verified archive identifiers.
 * @returns New candidate.
 */
export function draft(kind: Row['kind'], data: Partial<Fields>, files: string[]): Row {
  const field = (key: keyof Fields) => {
    const value = data[key]?.trim() ?? ''
    if (value.length > (key === 'note' ? 2000 : 256)) throw new FinanceError('单据字段过长，请核对原件。')
    return value
  }
  const invoiceType = field('invoiceType')
  return {
    id: randomUUID(), kind, files, state: 'active', manual: false, suspects: [],
    payer: field('payer'), payee: field('payee'), date: calendar(field('date')), cents: money(field('amount')),
    bank: kind === 'receipt' ? field('bank') : '', note: field('note'), number: field('number'),
    invoiceType: kind === 'invoice' && ['普通发票', '增值税专用发票'].includes(invoiceType) ? invoiceType : '',
  }
}

/** Get a non-retired entry by its database id.
 * @param book - Current snapshot.
 * @param id - Document id.
 * @returns Active or reviewable row.
 */
export function findRow(book: Book, id: string): Row {
  const row = book.rows.find(item => item.id === id && !['void', 'merged'].includes(item.state))
  if (!row) throw new FinanceError('记录不存在或已作废，请刷新台账。')
  return row
}

function classify(row: Row, others: Row[]): Row | undefined {
  row.suspects = []
  const missing = !row.date || !row.cents || !row.payer || !row.payee
    || (row.kind === 'invoice' && (!row.number || !row.invoiceType))
  const result = duplicates(row, others.filter(other => other.state === 'active'))
  const exact = others.find(item => item.id === result.exact)
  if (!missing && exact && row.invoiceType === exact.invoiceType) return exact
  row.suspects = [...new Set([...result.suspect, ...(exact ? [exact.id] : [])])]
  if (missing) row.state = 'incomplete'
  else if (row.suspects.length) row.state = 'duplicate'
  else row.state = 'active'
  return undefined
}

/** Register an upload, enriching an existing record when the same original returns.
 * @param book - Mutable transaction snapshot.
 * @param row - Extracted fields and verified file ids.
 * @returns Registered record and disposition.
 */
export function register(book: Book, row: Row): { id: string; result: string; state: Row['state'] } {
  const same = book.rows.find(other => other.kind === row.kind && other.state !== 'void' && other.state !== 'merged'
    && other.files.some(file => row.files.includes(file)))
  const exact = classify(row, book.rows)
  if (!same && exact && row.kind === 'receipt' && (row.manual || exact.manual)) {
    row.state = 'duplicate'
    row.suspects = [exact.id]
    book.rows.push(row)
    return { id: row.id, result: '已登记', state: row.state }
  }
  const target = same ?? exact
  if (target) {
    const prior = target.files.length
    target.files = [...new Set([...target.files, ...row.files])]
    return { id: target.id, result: prior === target.files.length ? '重复已跳过' : '已补充原件', state: target.state }
  }
  book.rows.push(row)
  return { id: row.id, result: '已登记', state: row.state }
}

/** Outstanding amount after previous, possibly partial allocations.
 * @param book - Current snapshot.
 * @param row - Payment or invoice.
 * @returns Remaining fen.
 */
export function remaining(book: Book, row: Row): number {
  return row.cents - book.links.reduce((sum, link) =>
    sum + (link.receiptId === row.id || link.invoiceId === row.id ? link.cents : 0), 0)
}

/** Apply a complete set of approved links in a single transaction.
 * @param book - Mutable transaction snapshot.
 * @param links - Allocations selected by the reviewer or the unambiguous matcher.
 */
export function allocate(book: Book, links: readonly Allocation[]): void {
  for (const link of links) {
    const a = findRow(book, link.receiptId)
    const b = findRow(book, link.invoiceId)
    if (a.kind !== 'receipt' || b.kind !== 'invoice' || a.state !== 'active' || b.state !== 'active'
      || !Number.isSafeInteger(link.cents) || link.cents <= 0
      || link.cents > Math.min(remaining(book, a), remaining(book, b))) {
      throw new FinanceError('单据状态或分配金额不符，请刷新后重新选择。')
    }
    const prior = book.links.find(item => item.receiptId === a.id && item.invoiceId === b.id)
    if (prior) book.links[book.links.indexOf(prior)] = { ...link, cents: prior.cents + link.cents }
    else book.links.push({ ...link })
    if (!remaining(book, a)) delete a.pendingMatch
    if (!remaining(book, b)) delete b.pendingMatch
  }
}

/** Reconcile after all documents in the batch have been registered.
 * @param book - Mutable snapshot.
 * @param batch - Limit writes to proposals touching these rows. Omit for a full review.
 * @returns Applied and proposed allocations. Previously undone links require review.
 */
export function reconcile(book: Book, batch?: ReadonlySet<string>): { automatic: Allocation[]; suggestions: Allocation[][] } {
  const active = book.rows.filter(row => row.state === 'active')
  const proposed = matchEntries(active, book.links)
  const manual = new Set(active.filter(row => row.manual).map(row => row.id))
  const relevant = (link: Allocation) => !batch || batch.has(link.receiptId) || batch.has(link.invoiceId)
  const candidates = proposed.automatic.filter(relevant)
  const automatic = candidates.filter(link => !manual.has(link.receiptId) && !manual.has(link.invoiceId))
  allocate(book, automatic)
  const suggestions = [
    ...proposed.suggestions.filter(group => group.some(relevant)),
    ...candidates.filter(link => !automatic.includes(link)).map(link => [link]),
  ]
  const pending = new Set(suggestions.flatMap(group => group.flatMap(link => [link.receiptId, link.invoiceId])))
  for (const row of active) {
    if (pending.has(row.id)) row.pendingMatch = true
    else if (!batch || batch.has(row.id)) delete row.pendingMatch
  }
  return { automatic, suggestions }
}

/** User-confirmed changes. Review always occurs outside the writer transaction. */
export type Change =
  | { action: 'edit'; fields: Partial<Fields> }
  | { action: 'unlink'; other: string }
  | { action: 'void' | 'distinct' }
  | { action: 'merge'; other: string }

/** Preview or apply a correction against a snapshot.
 * @param book - Copy for preview or locked transaction for commit.
 * @param id - Target row.
 * @param change - Reviewed operation.
 */
export function correct(book: Book, id: string, change: Change): void {
  const row = findRow(book, id)
  if (change.action === 'distinct' || change.action === 'merge') {
    if (row.state !== 'duplicate') throw new FinanceError('该记录不在疑似重复列表中。')
    if (change.action === 'merge') {
      const target = findRow(book, change.other)
      if (!row.suspects.includes(target.id) || target.state !== 'active') throw new FinanceError('请选择有效的原记录。')
      target.files = [...new Set([...target.files, ...row.files])]
      row.state = 'merged'
    } else row.state = 'active'
    row.suspects = []
    return
  }
  const removed = book.links.filter(link => (link.receiptId === id || link.invoiceId === id)
    && (change.action !== 'unlink' || (id !== change.other && [link.receiptId, link.invoiceId].includes(change.other))))
  if (change.action === 'unlink' && !removed.length) throw new FinanceError('未找到指定匹配关系。')
  if (change.action === 'edit') {
    const updated = draft(row.kind, { ...row, amount: (row.cents / 100).toFixed(2), ...change.fields }, row.files)
    if (change.fields.amount !== undefined && !updated.cents) throw new FinanceError('更正金额必须为正数，最多两位小数。')
    if (change.fields.date !== undefined && !updated.date) throw new FinanceError('更正日期无效。')
    if (classify(updated, book.rows.filter(item => item !== row))) throw new FinanceError('更正后与已有记录重复，请核对后作废多余记录。')
    if (updated.state === 'incomplete' && row.state !== 'incomplete') throw new FinanceError('请补齐双方、日期、金额和发票号码、票种。')
    const unchanged = (['payer', 'payee', 'number', 'bank', 'date', 'cents', 'invoiceType'] as const)
      .every(key => updated[key] === row[key])
    Object.assign(row, updated, { id, manual: row.manual })
    if (unchanged && row.state === 'active') return
    delete row.pendingMatch
  }
  if (change.action === 'void') {
    row.state = 'void'
    delete row.pendingMatch
  }
  book.links = book.links.filter(link => !removed.includes(link))
  for (const link of removed) {
    for (const other of book.rows) {
      if (other.id === link.receiptId || other.id === link.invoiceId) {
        other.manual = true
        delete other.pendingMatch
      }
    }
  }
}
