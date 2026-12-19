/** Project inventory settlement from normalized receipt and shipment rows. */

/** The project columns in the workbook's settlement priority order. */
export const PROJECTS = [
  { id: 'baoluo', header: '1.包罗', name: '包罗', index: 0 },
  { id: 'miniso', header: '2.名创', name: '名创', index: 1 },
  { id: 'pierreCardin', header: '3.皮尔卡丹', name: '皮尔卡丹', index: 2 },
  { id: 'it', header: '4.IT', name: 'IT', index: 3 },
  { id: 'markFairwhale', header: '5.马克华菲', name: '马克华菲', index: 4 },
] as const

/** A project identified independently of its display name. */
export type Project = typeof PROJECTS[number]['id']

type Quantities = [number, number, number, number, number]

/** One source row with a normalized barcode and whole quantities in project order. */
export interface InventoryRow {
  readonly barcode: string
  readonly quantities: Readonly<Quantities>
}

/** A single matched quantity owed by one project to another. */
export interface InventoryDebt {
  readonly barcode: string
  readonly debtor: Project
  readonly creditor: Project
  readonly quantity: number
}

/** A positive magnitude of an unmatched project balance. */
export interface InventoryRemainder {
  readonly barcode: string
  readonly project: Project
  readonly quantity: number
}

/** Counts and quantities for the export and the download panel. */
export interface ReconciliationSummary {
  readonly debtCount: number
  readonly debtQuantity: number
  readonly shortageQuantity: number
}

/** Settlement rows and any balances that remain after project matching. */
export interface Reconciliation {
  readonly debts: readonly InventoryDebt[]
  readonly shortages: readonly InventoryRemainder[]
  readonly surpluses: readonly InventoryRemainder[]
  readonly summary: ReconciliationSummary
}

/** A per-project source total or report total exceeds the exact integer range. */
export class InventoryOverflowError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor() {
    super('Inventory quantity exceeds the safe integer range')
    this.name = 'InventoryOverflowError'
  }
}

interface Totals {
  receipts: Quantities
  shipments: Quantities
}

function addQuantity(left: number, right: number): number {
  const total = left + right
  if (!Number.isSafeInteger(total)) throw new InventoryOverflowError()
  return total
}

function groupInventory(receipts: readonly InventoryRow[], shipments: readonly InventoryRow[]): Map<string, Totals> {
  const grouped = new Map<string, Totals>()
  for (const [kind, rows] of [['receipts', receipts], ['shipments', shipments]] as const) {
    for (const { barcode, quantities } of rows) {
      let totals = grouped.get(barcode)
      if (totals === undefined) {
        totals = { receipts: [0, 0, 0, 0, 0], shipments: [0, 0, 0, 0, 0] }
        grouped.set(barcode, totals)
      }
      for (const { index } of PROJECTS) {
        totals[kind][index] = addQuantity(totals[kind][index], quantities[index])
      }
    }
  }
  return grouped
}

/**
 * Match shortages against same-barcode surpluses in project column order.
 * @param receipts - Incoming whole quantities validated by the workbook reader.
 * @param shipments - Outgoing whole quantities validated by the workbook reader.
 * @returns Each matched debt once, with residual shortages, stock, and report totals.
 */
export function reconcile(receipts: readonly InventoryRow[], shipments: readonly InventoryRow[]): Reconciliation {
  const debts: InventoryDebt[] = []
  const shortages: InventoryRemainder[] = []
  const surpluses: InventoryRemainder[] = []
  let debtQuantity = 0
  let shortageQuantity = 0

  for (const [barcode, totals] of groupInventory(receipts, shipments)) {
    const net = totals.receipts
    for (const { index } of PROJECTS) net[index] -= totals.shipments[index]
    for (const debtor of PROJECTS) {
      for (const creditor of PROJECTS) {
        if (net[debtor.index] >= 0) break
        const available = net[creditor.index]
        if (available <= 0) continue
        const quantity = Math.min(-net[debtor.index], available)
        net[debtor.index] += quantity
        net[creditor.index] -= quantity
        debtQuantity = addQuantity(debtQuantity, quantity)
        debts.push({ barcode, debtor: debtor.id, creditor: creditor.id, quantity })
      }
    }
    for (const { id: project, index } of PROJECTS) {
      const quantity = net[index]
      if (quantity < 0) {
        shortageQuantity = addQuantity(shortageQuantity, -quantity)
        shortages.push({ barcode, project, quantity: -quantity })
      } else if (quantity > 0) {
        surpluses.push({ barcode, project, quantity })
      }
    }
  }

  return { debts, shortages, surpluses, summary: { debtCount: debts.length, debtQuantity, shortageQuantity } }
}
