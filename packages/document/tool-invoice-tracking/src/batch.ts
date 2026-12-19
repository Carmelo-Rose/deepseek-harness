/** Select review items from uploaded originals without narrowing their allocation alternatives. */
import type { Book } from './book.ts'
import { partyName, type Allocation } from './matching.ts'

/** Flag same-batch conflicts for inspection without generating allocation options.
 * @param book - Ledger after automatic matching.
 * @param rowIds - Originals from this upload.
 * @returns At most ten unallocated pairs with one matching party and equal amounts.
 */
export function partyDifferences(book: Book, rowIds: ReadonlySet<string>): { receiptId: string; invoiceId: string; field: 'payee' | 'payer' }[] {
  const used = new Set(book.links.flatMap(link => [link.receiptId, link.invoiceId]))
  const open = book.rows.filter(row => rowIds.has(row.id) && row.state === 'active' && !used.has(row.id))
  const invoices = open.filter(row => row.kind === 'invoice')
  const differences: { receiptId: string; invoiceId: string; field: 'payee' | 'payer' }[] = []
  for (const receipt of open) {
    if (receipt.kind !== 'receipt') continue
    for (const invoice of invoices) {
      if (receipt.cents !== invoice.cents) continue
      const buyer = partyName(receipt.payer) === partyName(invoice.payer)
      const seller = partyName(receipt.payee) === partyName(invoice.payee)
      if (buyer === seller) continue
      differences.push({ receiptId: receipt.id, invoiceId: invoice.id, field: buyer ? 'payee' : 'payer' })
      if (differences.length === 10) return differences
    }
  }
  return differences
}

/** Select rows and complete proposals that touch this batch, including historical counterparts.
 * @param book - Current ledger snapshot.
 * @param suggestions - Complete proposed allocations from reconciliation.
 * @param files - Original digests from uploads and any explicitly retried QR sources.
 * @param all - Explicit request to review the whole ledger.
 * @returns Directly uploaded rows and intact related proposals.
 */
export function selectReviewBatch(
  book: Book,
  suggestions: Allocation[][],
  files: readonly string[],
  all = false,
): { rowIds: Set<string>; suggestions: Allocation[][] } {
  const digests = new Set(files)
  const rowIds = new Set(book.rows.filter(row => all || row.files.some(file => digests.has(file))).map(row => row.id))
  return {
    rowIds,
    suggestions: suggestions.filter(group => group.some(link => rowIds.has(link.receiptId) || rowIds.has(link.invoiceId))),
  }
}
