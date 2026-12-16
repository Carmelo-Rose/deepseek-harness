import { describe, expect, it } from 'vitest'
import { duplicates, matchEntries, type Allocation, type MatchEntry } from '../src/matching.ts'

function receipt(id: string, cents: number, changes: Partial<MatchEntry> = {}): MatchEntry {
  return { id, kind: 'receipt', payer: '甲公司', payee: '乙公司', date: '2026-12-01', cents, number: id, bank: '银行', ...changes }
}

function invoice(id: string, cents: number, changes: Partial<MatchEntry> = {}): MatchEntry {
  return { ...receipt(id, cents), kind: 'invoice', bank: '', ...changes }
}

function assignment(receiptId: string, invoiceId: string, cents: number): Allocation {
  return { receiptId, invoiceId, cents }
}

describe('matchEntries', () => {
  it('automatically matches a unique full amount for the same parties across dates', () => {
    const result = matchEntries([
      receipt('r1', 12345, { payer: ' 甲公司 ' }),
      invoice('i1', 12345, { date: '2026-12-02' }),
      invoice('i2', 12345, { payer: '乙公司', payee: '甲公司' }),
    ], [])

    expect(result).toEqual({ automatic: [assignment('r1', 'i1', 12345)], suggestions: [] })
  })

  it('leaves equal amounts with multiple possible partners for review', () => {
    const result = matchEntries([receipt('r1', 100), receipt('r2', 100), invoice('i1', 100)], [])

    expect(result.automatic).toEqual([])
    expect(result.suggestions).toEqual([[assignment('r1', 'i1', 100)], [assignment('r2', 'i1', 100)]])
  })

  it('suggests splitting a receipt or merging receipts into one invoice', () => {
    const split = matchEntries([receipt('r1', 100), invoice('i1', 60), invoice('i2', 40)], [])
    const merge = matchEntries([receipt('r1', 60), receipt('r2', 40), invoice('i1', 100)], [])

    expect(split.automatic).toEqual([])
    expect(split.suggestions).toContainEqual([assignment('r1', 'i1', 60), assignment('r1', 'i2', 40)])
    expect(merge.automatic).toEqual([])
    expect(merge.suggestions).toContainEqual([assignment('r1', 'i1', 60), assignment('r2', 'i1', 40)])
  })

  it('keeps a full pair for review when a split or merge could compete with it', () => {
    const split = matchEntries([receipt('r1', 100), invoice('i1', 100), invoice('i2', 60), invoice('i3', 40)], [])
    const merge = matchEntries([receipt('r1', 100), receipt('r2', 50), invoice('i1', 100), invoice('i2', 150)], [])

    expect(split.automatic).toEqual([])
    expect(split.suggestions).toContainEqual([assignment('r1', 'i2', 60), assignment('r1', 'i3', 40)])
    expect(merge.automatic).toEqual([])
    expect(merge.suggestions).toContainEqual([assignment('r1', 'i2', 100), assignment('r2', 'i2', 50)])
  })

  it('can suggest a split involving more than two documents', () => {
    const result = matchEntries([receipt('r1', 100), invoice('i1', 50), invoice('i2', 30), invoice('i3', 20)], [])

    expect(result.automatic).toEqual([])
    expect(result.suggestions).toContainEqual([
      assignment('r1', 'i1', 50), assignment('r1', 'i2', 30), assignment('r1', 'i3', 20),
    ])
  })

  it('uses remaining balances and requires review for previously allocated records', () => {
    const result = matchEntries(
      [receipt('r1', 100), invoice('i1', 20), invoice('i2', 80)],
      [assignment('r1', 'i1', 20)],
    )

    expect(result).toEqual({ automatic: [], suggestions: [[assignment('r1', 'i2', 80)]] })
  })

  it('suggests only the available amount for an incomplete pair', () => {
    const result = matchEntries([receipt('r1', 100), invoice('i1', 60)], [])

    expect(result).toEqual({ automatic: [], suggestions: [[assignment('r1', 'i1', 60)]] })
  })

  it('does not allocate invalid amounts, duplicate IDs, or overallocated records', () => {
    const result = matchEntries([
      receipt('r1', 100), receipt('r2', 1.5), receipt('r3', 100), receipt('r3', 100), invoice('i1', 100),
    ], [assignment('r1', 'i1', 101)])

    expect(result).toEqual({ automatic: [], suggestions: [] })
  })
})

describe('duplicates', () => {
  it('identifies an invoice by its number and details and flags conflicting details', () => {
    const entry = invoice('i1', 100, { number: 'INV-1' })
    const existing = [
      invoice('i2', 100, { number: 'INV-1' }),
      invoice('i3', 200, { number: 'INV-1' }),
      invoice('i4', 100, { number: 'INV-2' }),
    ]

    expect(duplicates(entry, existing)).toEqual({ exact: 'i2', suspect: ['i3'] })
  })

  it('scopes receipt numbers to the bank and flags conflicting details', () => {
    const entry = receipt('r1', 100, { number: 'TX-1' })
    const existing = [
      receipt('r2', 100, { number: 'TX-1' }),
      receipt('r3', 200, { number: 'TX-1' }),
      receipt('r4', 100, { number: 'TX-1', bank: '另一银行' }),
      receipt('r5', 100, { number: 'TX-2' }),
    ]

    expect(duplicates(entry, existing)).toEqual({ exact: 'r2', suspect: ['r3'] })
  })

  it('flags matching details without a number for review', () => {
    const entry = receipt('r1', 100, { number: '' })
    const existing = [
      receipt('r2', 100, { number: '' }),
      receipt('r3', 100, { number: 'TX-1' }),
      receipt('r4', 100, { number: 'TX-2', date: '2026-12-02' }),
      invoice('i1', 100),
    ]

    expect(duplicates(entry, existing)).toEqual({ suspect: ['r2', 'r3'] })
  })

  it('keeps a receipt with an unknown bank for review even when its number agrees', () => {
    const entry = receipt('r1', 100, { number: 'TX-1', bank: '' })

    expect(duplicates(entry, [receipt('r2', 100, { number: 'TX-1' })])).toEqual({ suspect: ['r2'] })
  })
})
