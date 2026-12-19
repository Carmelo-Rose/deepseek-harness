/** Read only labelled invoice header fields. Never infer a receipt from its invoice. */
import type { Fields } from './book.ts'

interface Piece { x: number; y: number; text: string }
interface Header { payer?: string; payee?: string; number?: string }

function validNumber(value: string): boolean {
  return /^(?:\d{8}|\d{20})$/u.test(value)
}

/** Interpret the side-by-side buyer and seller columns of a Chinese invoice.
 * @param pieces Positioned text from the first page, in PDF points.
 * @returns Unambiguous fields. An empty number marks a conflicting or malformed label.
 */
export function invoiceHeader(pieces: Piece[]): Header {
  const items = pieces.map(item => ({ ...item, text: item.text.trim() })).filter(item => item.text)
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Piece[][] = []
  for (const item of items) {
    const line = lines.at(-1)
    const first = line?.[0]
    if (line && first && Math.abs(first.y - item.y) < 3) line.push(item)
    else lines.push([item])
  }
  const header: Header = {}
  const labels: Piece[] = []
  const numbers: string[] = []
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x)
    const text = line.map(piece => piece.text).join('').replaceAll(/\s/gu, '')
    for (const match of text.matchAll(/发票号码[：:]?(\d*)/gu)) numbers.push(match[1] ?? '')
    labels.push(...line.filter(item => /^名\s*称(?:\s*[：:]|$)/u.test(item.text)))
  }
  if (numbers.length) {
    const [number] = numbers
    header.number = numbers.length === 1 && number !== undefined && validNumber(number) ? number : ''
  }
  if (labels.length !== 2) return header
  const [left, right] = labels.sort((a, b) => a.x - b.x)
  if (!left || !right || right.x - left.x < 100 || Math.abs(left.y - right.y) >= 3) return header
  const name = (label: Piece) => {
    const inline = label.text.replace(/^名\s*称\s*[：:]?\s*/u, '')
    const cells = items.filter(item => Math.abs(item.y - label.y) < 3
      && item.x > label.x + 5 && item.x < label.x + Math.min(230, right.x - left.x - 12))
    const values = [inline, ...cells.map(cell => cell.text)].filter(value => value && !/^[：:]$/u.test(value))
    const value = values.length === 1 ? values[0] : undefined
    return value && value.length >= 2 && value.length <= 256 && !/[\p{Cc}\ufffd]|纳税人识别号|统一社会信用代码/u.test(value) ? value : undefined
  }
  const payer = name(left)
  const payee = name(right)
  if (payer && payee) Object.assign(header, { payer, payee })
  return header
}

/** Check the model reading before classifying, deduplicating or matching a new invoice.
 * @param input Values read by the model.
 * @param header PDF text evidence. Image-only uploads omit this argument.
 * @returns Values to register, names of corrected fields and whether to require review.
 */
export function checkInvoice(input: Partial<Fields>, header?: Header): { fields: Partial<Fields>; corrected: string[]; review: boolean } {
  const fields = { ...input }
  const corrected: string[] = []
  for (const key of ['number', 'payer', 'payee'] as const) {
    const value = header?.[key]
    if (value && fields[key]?.trim() !== value) {
      fields[key] = value
      corrected.push(key)
    }
  }
  if (header?.number === '' || !validNumber(fields.number?.trim() ?? '')) fields.number = ''
  const review = !fields.number || (!!header && (!header.number || !header.payer || !header.payee))
  return { fields, corrected, review }
}

/** Read an owned copy outside the ledger transaction. Keep scans and unreadable layouts reviewable.
 * @param data Archived or uploaded PDF bytes.
 * @param signal Cancellation of the registration.
 * @returns First-page evidence, or no verified fields when text extraction is unavailable.
 */
export async function readInvoiceHeader(data: Uint8Array, signal: AbortSignal): Promise<Header> {
  signal.throwIfAborted()
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  signal.throwIfAborted()
  const task = getDocument({ data: Uint8Array.from(data), verbosity: 0, useSystemFonts: false, disableFontFace: true })
  let disposal: Promise<void> | undefined
  const dispose = () => disposal ??= task.destroy()
  const cancel = () => {
    // The finally block awaits this same promise and propagates any teardown failure.
    void dispose().catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const doc = await task.promise
    signal.throwIfAborted()
    const page = await doc.getPage(1)
    signal.throwIfAborted()
    const content = await page.getTextContent()
    signal.throwIfAborted()
    const pieces: Piece[] = []
    for (const item of content.items) {
      if (!('str' in item)) continue
      if (pieces.length >= 10000) return {}
      pieces.push({ x: Number(item.transform[4]), y: Number(item.transform[5]), text: item.str })
    }
    return invoiceHeader(pieces)
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof Error)) throw error
    return {}
  } finally {
    signal.removeEventListener('abort', cancel)
    await dispose()
  }
}
