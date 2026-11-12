/** Session records for browser-executed inventory reconciliations. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-session/types'

/** Identity shared by one browser calculation and its session record. */
export type InventoryRunId = Branded<'InventoryRunId'>

/** Localizable errors produced by workbook admission or calculation. */
export type InventoryErrorCode = 'invalidWorkbook' | 'missingSheet' | 'invalidHeader' | 'missingBarcode'
  | 'invalidBarcode' | 'invalidQuantity' | 'conflictingStyle' | 'unsupportedWorkbook' | 'tooLarge'
  | 'overflow' | 'timeout' | 'invalidExtension' | 'unavailable'

/** A workbook checkpoint written by an earlier inventory test build. */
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
     * Historical browser inventory checkpoint retained for Session replay.
     * @param data - Workbook name, user text, and calculation status from the earlier writer.
     */
    'inventory/reconciliation': InventoryRecord
  }
}
