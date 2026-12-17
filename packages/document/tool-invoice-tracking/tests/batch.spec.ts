/** Batch review follows uploaded originals and keeps each proposed allocation intact. */
import { describe, expect, it } from 'vitest'
import { partyDifferences, selectReviewBatch } from '../src/batch.ts'
import { draft, reconcile, type Book, type Row } from '../src/book.ts'
import type { Allocation } from '../src/matching.ts'

function row(id: string, kind: Row['kind'], files: string[], date = '2026-12-01'): Row {
  return { ...draft(kind, { payer: '甲', payee: '乙', date, amount: '100', number: id, invoiceType: '普通发票' }, files), id }
}

function link(receiptId: string, invoiceId: string, cents = 10000): Allocation {
  return { receiptId, invoiceId, cents }
}

describe('selectReviewBatch', () => {
  it('matches a new upload to an older invoice without settling unrelated records', () => {
    const book: Book = { revision: 0, links: [], rows: [
      row('new', 'receipt', ['new']), row('prior', 'invoice', ['prior'], '2026-11-01'),
      { ...row('r', 'receipt', ['r']), payer: '丙' }, { ...row('i', 'invoice', ['i']), payer: '丙' },
    ] }
    expect(reconcile(book, new Set(['new'])).automatic).toEqual([link('new', 'prior')])
    expect(book.links).toEqual([link('new', 'prior')])
    expect(reconcile(book, new Set()).automatic).toEqual([])
    expect(reconcile(book).automatic).toEqual([link('r', 'i')])
  })

  it('flags a differing payee without suggesting that equal amounts identify a payment', () => {
    const receipt = row('r', 'receipt', ['png'])
    const invoice = { ...row('i', 'invoice', ['pdf']), payee: '其他单位' }
    const book: Book = { revision: 0, links: [], rows: [receipt, invoice] }
    expect(partyDifferences(book, new Set(['r', 'i']))).toEqual([
      { receiptId: 'r', invoiceId: 'i', field: 'payee' },
    ])
    expect(partyDifferences(book, new Set(['i']))).toEqual([])
    expect(book.links).toEqual([])
  })

  it('excludes unrelated pending records and keeps complete directly related cross-month alternatives', () => {
    const book: Book = { revision: 0, links: [], rows: [
      row('new', 'receipt', ['new-file']), row('old-invoice', 'invoice', ['old-file'], '2026-11-01'),
      row('old-receipt', 'receipt', ['other-file'], '2026-11-02'), row('other-invoice', 'invoice', ['third-file']),
    ] }
    const related = [link('new', 'old-invoice', 6000), link('new', 'other-invoice', 4000)]
    const unrelated = [link('old-receipt', 'other-invoice')]
    const selected = selectReviewBatch(book, [related, unrelated], ['new-file'])
    expect([...selected.rowIds]).toEqual(['new'])
    expect(selected.suggestions).toEqual([related])
  })

  it('recognizes the QR source and the downloaded PDF as originals of the same row', () => {
    const book: Book = { revision: 0, links: [], rows: [row('invoice', 'invoice', ['qr-hash', 'pdf-hash'])] }
    for (const hash of ['qr-hash', 'pdf-hash']) {
      expect([...selectReviewBatch(book, [], [hash]).rowIds]).toEqual(['invoice'])
    }
  })

  it('keeps the whole proposal when the uploaded invoice is a later member of a merge', () => {
    const book: Book = { revision: 0, links: [], rows: [
      row('old-r', 'receipt', ['old-r-file'], '2026-11-01'), row('new-r', 'receipt', ['new-r-file']),
      row('new-i', 'invoice', ['new-i-file']), row('old-i', 'invoice', ['old-i-file']),
    ] }
    const merge = [link('old-r', 'new-i', 6000), link('new-r', 'new-i', 4000)]
    const other = [link('old-r', 'old-i')]
    expect(selectReviewBatch(book, [merge, other], ['new-i-file']).suggestions).toEqual([merge])
  })

  it('leaves older duplicate and incomplete records outside the selected rows', () => {
    const duplicate = { ...row('duplicate', 'invoice', ['old-file']), state: 'duplicate' as const }
    const incomplete = { ...row('incomplete', 'invoice', ['older-file']), state: 'incomplete' as const }
    const current = { ...row('current', 'invoice', ['current-file']), state: 'incomplete' as const }
    const book: Book = { revision: 0, links: [], rows: [duplicate, incomplete, current] }
    expect([...selectReviewBatch(book, [], ['current-file']).rowIds]).toEqual(['current'])
  })

  it('requires an explicit request to review the whole ledger, including without uploads', () => {
    const book: Book = { revision: 0, links: [], rows: [row('r', 'receipt', ['a']), row('i', 'invoice', ['b'])] }
    const suggestions = [[link('r', 'i')]]
    expect(selectReviewBatch(book, suggestions, []).suggestions).toEqual([])
    expect([...selectReviewBatch(book, suggestions, []).rowIds]).toEqual([])
    expect(selectReviewBatch(book, suggestions, [], true).suggestions).toEqual(suggestions)
    expect([...selectReviewBatch(book, suggestions, [], true).rowIds]).toEqual(['r', 'i'])
  })
})
