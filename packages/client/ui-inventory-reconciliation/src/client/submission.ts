/** Replay recognition for inventory prompts written before the command path. */
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { en, zh } from './locales.ts'

const HEADERS = [zh['submission.header'], en['submission.header']].map(value => value.replace('{filename}', ''))
const INSTRUCTIONS = [zh['submission.instruction'], en['submission.instruction']].map(value => `\n${value}`)

/** A submitted result referenced by an ordinary user message. */
export interface SubmittedInventory {
  readonly kind: 'submitted'
  readonly id: SessionRequestId
  readonly filename: string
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
