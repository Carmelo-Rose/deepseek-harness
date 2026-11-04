/** Shared argument format for a completed browser inventory calculation. */

/** Durable conversation command for inventory reconciliation. */
export const INVENTORY_COMMAND = 'inventory-reconciliation'

/** The quantities displayed in the result card and retained in history. */
export interface InventorySummary {
  readonly debtCount: number
  readonly debtQuantity: number
  readonly shortageQuantity: number
}

/** Browser result metadata. Workbook bytes are held separately on the page. */
export interface InventoryCommandInput {
  readonly filename: string
  readonly summary: InventorySummary
}

function isQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * Decode the command arguments at dispatch and when reopening a conversation.
 * @param args - JSON tuple of filename, transfer count, transfer units, and shortage units.
 * @returns Valid metadata, or undefined when the arguments are malformed.
 */
export function readInventoryCommand(args: string | null): InventoryCommandInput | undefined {
  if (args === null || args.length > 4096) return undefined
  let value: unknown
  try {
    value = JSON.parse(args)
  } catch (_error) {
    return undefined
  }
  if (!Array.isArray(value) || value.length !== 4) return undefined
  const parts: readonly unknown[] = value
  const [filename, debtCount, debtQuantity, shortageQuantity] = parts
  if (typeof filename !== 'string' || !/\.xlsx$/iu.test(filename) || /[\r\n]/u.test(filename)
    || !isQuantity(debtCount) || !isQuantity(debtQuantity) || !isQuantity(shortageQuantity)) return undefined
  return { filename, summary: { debtCount, debtQuantity, shortageQuantity } }
}
