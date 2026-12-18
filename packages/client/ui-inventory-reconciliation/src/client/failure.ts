/** Localized workbook failures for the composer and historical records. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { InventoryWorkbookError, type InventoryErrorCode } from './protocol.ts'

/** A correctable workbook failure and its optional location. */
export interface InventoryFailure {
  readonly code: InventoryErrorCode
  readonly sheet?: string
  readonly cell?: string
}

/**
 * Convert an unknown Worker failure to a localized category.
 * @param reason - Worker failure.
 * @returns The known issue or a generic unavailable issue.
 */
export function inventoryFailure(reason: unknown): InventoryFailure {
  if (!(reason instanceof InventoryWorkbookError)) return { code: 'unavailable' }
  return { code: reason.code, ...(reason.sheet === undefined ? {} : { sheet: reason.sheet }),
    ...(reason.cell === undefined ? {} : { cell: reason.cell }) }
}

/**
 * Describe a workbook issue at its sheet or cell when known.
 * @param failure - Localized issue category and location.
 * @param t - Inventory dictionary.
 * @returns Message displayed near the input or historical result.
 */
export function failureText(failure: InventoryFailure, t: PropsLocale<'inventoryReconciliation'>['t']): string {
  const issue = t(`error.${failure.code}`)
  if (failure.sheet === undefined) return issue
  if (failure.cell === undefined) return t('error.atSheet', { sheet: failure.sheet, issue })
  return t('error.atCell', { sheet: failure.sheet, cell: failure.cell, issue })
}
