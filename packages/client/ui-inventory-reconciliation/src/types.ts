/** Session records for browser-executed inventory reconciliations. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity shared by one browser calculation and its session record. */
export type InventoryRunId = Branded<'InventoryRunId'>

/** Localizable errors produced by workbook admission or calculation. */
export type InventoryErrorCode = 'invalidWorkbook' | 'missingSheet' | 'invalidHeader' | 'missingBarcode'
  | 'invalidBarcode' | 'invalidQuantity' | 'conflictingStyle' | 'unsupportedWorkbook' | 'tooLarge'
  | 'overflow' | 'timeout' | 'invalidExtension' | 'unavailable'

/** One submitted workbook and its current calculation result. */
export type InventoryRecord = {
  readonly id: InventoryRunId
  readonly filename: string
  readonly prompt: string
} & (
  | { readonly status: 'running' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'ready'; readonly debtCount: number; readonly debtQuantity: number; readonly shortageQuantity: number }
  | { readonly status: 'failed'; readonly code: InventoryErrorCode; readonly sheet?: string; readonly cell?: string }
)

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Records one browser inventory calculation and its latest result.
     * @param data - Workbook name, user text, and calculation status.
     */
    'inventory/reconciliation': InventoryRecord
  }
}
