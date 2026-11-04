/** Plain conversation messages for browser-computed inventory results. */
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { en, zh } from './locales.ts'
import type { InventoryRunResult } from './protocol.ts'

const HEADERS = [zh['submission.header'], en['submission.header']].map(value => value.replace('{filename}', ''))
const INSTRUCTIONS = [zh['submission.instruction'], en['submission.instruction']].map(value => `\n${value}`)

/** A submitted result referenced by an ordinary user message. */
export interface SubmittedInventory {
  readonly kind: 'submitted'
  readonly id: SessionRequestId
  readonly filename: string
}

/**
 * Build the ordinary user message sent after browser calculation.
 * @param filename - Selected workbook name.
 * @param prompt - User's optional note.
 * @param summary - Browser-computed totals.
 * @param t - Inventory dictionary.
 * @returns Text admitted into the normal conversation turn.
 */
export function inventorySubmissionText(
  filename: string,
  prompt: string,
  summary: InventoryRunResult['summary'],
  t: PropsLocale<'inventoryReconciliation'>['t'],
): string {
  const name = filename.replace(/[\r\n]/gu, ' ')
  return [
    t('submission.header', { filename: name }),
    prompt || t('defaultRequest'),
    t(summary.shortageQuantity > 0 ? 'summary.withShortage' : 'summary.complete', {
      count: summary.debtCount, quantity: summary.debtQuantity, shortage: summary.shortageQuantity,
    }),
    t('submission.instruction'),
  ].join('\n')
}

/**
 * Identify a workbook submission from its ordinary message text.
 * @param text - User message text.
 * @param id - Prompt identity recorded by the Session controller.
 * @returns Result display data, or undefined for another message.
 */
export function submittedInventory(text: string, id: SessionRequestId): SubmittedInventory | undefined {
  if (!INSTRUCTIONS.some(value => text.endsWith(value))) return undefined
  const first = text.split('\n', 1)[0] ?? ''
  const header = HEADERS.find(value => first.startsWith(value))
  if (header === undefined) return undefined
  const filename = first.slice(header.length)
  return filename === '' ? undefined : { kind: 'submitted', id, filename }
}
