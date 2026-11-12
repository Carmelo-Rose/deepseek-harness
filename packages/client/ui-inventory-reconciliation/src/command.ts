/** Shared argument format for one browser inventory calculation. */

import type { InventoryErrorCode } from './types.ts'

/** Durable conversation command for inventory reconciliation. */
export const INVENTORY_COMMAND = 'inventory-reconciliation'

/** The quantities displayed in the result card and retained in history. */
export interface InventorySummary {
  readonly debtCount: number
  readonly debtQuantity: number
  readonly shortageQuantity: number
}

/** A workbook the browser could not reconcile, retained without its bytes. */
export interface InventoryCommandFailure {
  readonly code: InventoryErrorCode
  readonly sheet?: string
  readonly cell?: string
}

/**
 * Browser result metadata for one workbook.
 * Workbook bytes are held separately on the page.
 */
export type InventoryCommandInput = {
  readonly filename: string
  readonly summary: InventorySummary
  readonly failure?: undefined
} | {
  readonly filename: string
  readonly summary?: undefined
  readonly failure: InventoryCommandFailure
}

function isQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isErrorCode(value: unknown): value is InventoryErrorCode {
  return value === 'invalidWorkbook' || value === 'missingSheet' || value === 'invalidHeader'
    || value === 'missingBarcode' || value === 'invalidBarcode' || value === 'invalidQuantity'
    || value === 'conflictingStyle' || value === 'unsupportedWorkbook' || value === 'tooLarge'
    || value === 'overflow' || value === 'timeout' || value === 'invalidExtension' || value === 'unavailable'
}

function readLocated(value: unknown): string | undefined | false {
  if (value === null) return undefined
  if (typeof value !== 'string' || value === '') return false
  return value
}

function readFailure(code: unknown, sheet: unknown, cell: unknown): InventoryCommandFailure | undefined {
  const locatedSheet = readLocated(sheet)
  const locatedCell = readLocated(cell)
  if (!isErrorCode(code) || locatedSheet === false || locatedCell === false) return undefined
  if (locatedCell !== undefined && locatedSheet === undefined) return undefined
  return {
    code,
    ...(locatedSheet === undefined ? {} : { sheet: locatedSheet }),
    ...(locatedCell === undefined ? {} : { cell: locatedCell }),
  }
}

/**
 * Encode one workbook result for the conversation command.
 * @param input - File name plus either totals or the failure category.
 * @returns JSON arguments stored on `command/run`.
 */
export function formatInventoryCommand(input: InventoryCommandInput): string {
  if (input.failure !== undefined) {
    return JSON.stringify([
      input.filename, input.failure.code, input.failure.sheet ?? null, input.failure.cell ?? null,
    ])
  }
  const { debtCount, debtQuantity, shortageQuantity } = input.summary
  return JSON.stringify([input.filename, debtCount, debtQuantity, shortageQuantity])
}

/**
 * Decode the command arguments at dispatch and when reopening a conversation.
 * A success tuple is filename, transfer count, transfer units, and shortage units.
 * A failure tuple is filename, error code, sheet or null, and cell or null.
 * @param args - JSON tuple recorded for one workbook.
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
  const [filename, second, third, fourth] = parts
  if (typeof filename !== 'string' || !/\.xlsx$/iu.test(filename) || /[\r\n]/u.test(filename)) return undefined
  if (isQuantity(second) && isQuantity(third) && isQuantity(fourth)) {
    return { filename, summary: { debtCount: second, debtQuantity: third, shortageQuantity: fourth } }
  }
  const failure = readFailure(second, third, fourth)
  return failure === undefined ? undefined : { filename, failure }
}
