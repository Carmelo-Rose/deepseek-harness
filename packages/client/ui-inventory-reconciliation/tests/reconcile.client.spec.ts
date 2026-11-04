/** Project-order matching and residual balances. */
import { describe, expect, it } from 'vitest'
import { InventoryOverflowError, reconcile, type InventoryRow } from '../src/client/reconcile.ts'

describe('inventory reconciliation', () => {
  it('reports five unique debts and the remaining stock from the sample', () => {
    const receipts: InventoryRow[] = [
      { barcode: '6251105603', quantities: [187, 63, 0, 0, 0] },
      { barcode: '6251109504', quantities: [250, 200, 10, 0, 0] },
      { barcode: '6251109403', quantities: [0, 48, 0, 0, 0] },
      { barcode: '6251110303', quantities: [20, 0, 0, 0, 0] },
      { barcode: '6251110802', quantities: [0, 0, 0, 10, 0] },
      { barcode: '6251111603', quantities: [0, 0, 0, 0, 5] },
    ]
    const shipments: InventoryRow[] = [
      { barcode: '6251105603', quantities: [200, 40, 10, 0, 0] },
      { barcode: '6251109504', quantities: [200, 250, 0, 0, 0] },
      { barcode: '6251109403', quantities: [0, 48, 0, 0, 0] },
      { barcode: '6251110303', quantities: [0, 20, 0, 0, 0] },
      { barcode: '6251110802', quantities: [0, 0, 0, 5, 5] },
      { barcode: '6251111603', quantities: [0, 0, 0, 0, 5] },
    ]

    expect(reconcile(receipts, shipments)).toEqual({
      debts: [
        { barcode: '6251105603', debtor: 'baoluo', creditor: 'miniso', quantity: 13 },
        { barcode: '6251105603', debtor: 'pierreCardin', creditor: 'miniso', quantity: 10 },
        { barcode: '6251109504', debtor: 'miniso', creditor: 'baoluo', quantity: 50 },
        { barcode: '6251110303', debtor: 'miniso', creditor: 'baoluo', quantity: 20 },
        { barcode: '6251110802', debtor: 'markFairwhale', creditor: 'it', quantity: 5 },
      ],
      shortages: [],
      surpluses: [{ barcode: '6251109504', project: 'pierreCardin', quantity: 10 }],
      summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 },
    })
  })

  it('sums repeated barcodes and gives earlier debtors and creditors priority', () => {
    const result = reconcile([
      { barcode: '001', quantities: [0, 0, 3, 4, 0] },
      { barcode: '001', quantities: [0, 0, 2, 0, 0] },
      { barcode: '0007', quantities: [0, 0, 0, 0, 7] },
    ], [
      { barcode: '001', quantities: [6, 4, 0, 0, 0] },
      { barcode: '001', quantities: [2, 0, 0, 0, 0] },
      { barcode: '007', quantities: [6, 0, 0, 0, 0] },
    ])

    expect(result).toEqual({
      debts: [
        { barcode: '001', debtor: 'baoluo', creditor: 'pierreCardin', quantity: 5 },
        { barcode: '001', debtor: 'baoluo', creditor: 'it', quantity: 3 },
        { barcode: '001', debtor: 'miniso', creditor: 'it', quantity: 1 },
      ],
      shortages: [
        { barcode: '001', project: 'miniso', quantity: 3 },
        { barcode: '007', project: 'baoluo', quantity: 6 },
      ],
      surpluses: [{ barcode: '0007', project: 'markFairwhale', quantity: 7 }],
      summary: { debtCount: 3, debtQuantity: 9, shortageQuantity: 9 },
    })
  })

  it('returns zero report totals for empty input', () => {
    expect(reconcile([], [])).toEqual({
      debts: [],
      shortages: [],
      surpluses: [],
      summary: { debtCount: 0, debtQuantity: 0, shortageQuantity: 0 },
    })
  })

  it('rejects source and report totals outside the exact integer range', () => {
    const max = Number.MAX_SAFE_INTEGER
    const receipts: InventoryRow[] = [
      { barcode: 'A', quantities: [max, 0, 0, 0, 0] },
      { barcode: 'B', quantities: [1, 0, 0, 0, 0] },
    ]
    const shipments: InventoryRow[] = [
      { barcode: 'A', quantities: [0, max, 0, 0, 0] },
      { barcode: 'B', quantities: [0, 1, 0, 0, 0] },
    ]
    expect(() => reconcile([...receipts, { barcode: 'A', quantities: [1, 0, 0, 0, 0] }], [])).toThrow(InventoryOverflowError)
    expect(() => reconcile(receipts, shipments)).toThrow(InventoryOverflowError)
    expect(() => reconcile([], shipments)).toThrow(InventoryOverflowError)
  })
})
