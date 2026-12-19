/**
 * Pure derivation of ledger lines from one Session's stored event log.
 * @module @deepseek-ai/dsh-experimental-feedback-ledger/exchange
 */

import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-command-feedback'
import type {} from '@deepseek-ai/dsh-message-feedback'
import type { FeedbackLedgerExchange, FeedbackLedgerLine } from './types.ts'

/** UTF-16 code unit bound for a copied prompt. */
export const PROMPT_MAX_CHARS = 4000
/** UTF-16 code unit bound for a copied assistant response. */
export const RESPONSE_MAX_CHARS = 8000

/** Stored Session log plus the header facts a ledger line copies. */
export interface StoredLog {
  readonly header: Pick<SessionHeader, 'id' | 'cwd'>
  /** Number of leading events inherited from a fork parent. */
  readonly inheritedEventCount: number
  /** Contiguous events from seq 0. */
  readonly events: readonly SessionEvent[]
}

type Content = Extract<SessionEvent, { type: 'assistant/message' }>['data']['message']['content']

/** Join a message's text blocks; other block kinds carry no prose. */
function textOf(content: Content): string {
  return content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
}

function cut(text: string, max: number): { text: string; truncated: boolean } {
  return text.length <= max ? { text, truncated: false } : { text: text.slice(0, max), truncated: true }
}

/**
 * Whether an event is feedback this Session owns, excluding a fork parent's
 * entries carried in the inherited prefix.
 * @param log - the Session the event belongs to.
 * @param event - candidate event.
 * @returns true for an owned `feedback/record`, `feedback/message-put`, or `feedback/message-delete`.
 */
export function isOwnFeedback(log: Pick<StoredLog, 'header' | 'inheritedEventCount'>, event: SessionEvent): boolean {
  switch (event.type) {
    case 'feedback/record': return event.seq >= log.inheritedEventCount
    case 'feedback/message-put':
    case 'feedback/message-delete': return event.data.sessionId === log.header.id
    default: return false
  }
}

/**
 * Copy the exchange ending at `end`: the assistant message there, or for a
 * Session-level remark, the last assistant message with text before it.
 */
function exchangeAt(log: StoredLog, end: number, messageId?: string): FeedbackLedgerExchange {
  const { events } = log
  let answer = -1
  for (let index = Math.min(end, events.length) - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    if (event.type !== 'assistant/message' || !isAppendSurfaceEvent(event)) continue
    if (messageId === undefined ? textOf(event.data.message.content) !== '' : event.data.message.id === messageId) {
      answer = index
      break
    }
  }
  let title: string | undefined
  for (let index = events.length - 1; index >= 0 && title === undefined; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    if ((event.type as string) !== 'session/title') continue
    const value = (event.data as { title?: unknown }).title
    if (typeof value === 'string' && value !== '') title = value
  }
  const shared = {
    ...(log.header.cwd === undefined ? {} : { cwd: log.header.cwd }),
    ...(title === undefined ? {} : { sessionTitle: title }),
  }
  if (answer < 0) return shared
  const message = events[answer] as Extract<SessionEvent, { type: 'assistant/message' }>
  let prompt = -1
  for (let index = answer - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    if (event.type === 'user/message' && isAppendSurfaceEvent(event) && event.data.source.kind === 'user') {
      prompt = index
      break
    }
  }
  const tools: string[] = []
  for (let index = prompt + 1; index < answer; index += 1) {
    const event = events[index]
    if (event === undefined) continue
    if (event.type === 'tool/call' && !tools.includes(event.data.name)) tools.push(event.data.name)
  }
  const response = cut(textOf(message.data.message.content), RESPONSE_MAX_CHARS)
  const promptEvent = prompt < 0 ? undefined : events[prompt] as Extract<SessionEvent, { type: 'user/message' }>
  const promptText = promptEvent === undefined ? undefined : cut(textOf(promptEvent.data.content), PROMPT_MAX_CHARS)
  const promptFields: { prompt?: string; promptTruncated?: true } = {}
  if (promptText !== undefined) {
    promptFields.prompt = promptText.text
    if (promptText.truncated) promptFields.promptTruncated = true
  }
  return {
    ...shared,
    ...promptFields,
    response: response.text,
    ...(response.truncated ? { responseTruncated: true as const } : {}),
    provider: message.data.message.source.provider,
    model: message.data.message.source.model,
    ...(tools.length === 0 ? {} : { tools }),
  }
}

/**
 * Build the ledger line for one owned feedback event.
 * @param log - the Session's stored log; it need not contain `event` itself.
 * @param event - an event accepted by {@link isOwnFeedback}.
 * @returns the source line, or undefined for any other event. The writer assigns its final fold `at` before appending.
 */
export function ledgerLine(log: StoredLog, event: SessionEvent): FeedbackLedgerLine | undefined {
  if (!isOwnFeedback(log, event)) return undefined
  const sessionId = log.header.id as string
  switch (event.type) {
    case 'feedback/message-put': {
      const { item } = event.data
      return {
        v: 1, op: 'put', kind: 'message', id: `m:${sessionId}:${item.messageId}`, at: item.updatedAt,
        sessionId, seq: event.seq, messageId: item.messageId, rating: item.rating,
        ...(item.category === undefined ? {} : { category: item.category }),
        ...(item.note === undefined ? {} : { note: item.note }),
        createdAt: item.createdAt, updatedAt: item.updatedAt,
        ...exchangeAt(log, event.seq, item.messageId),
      }
    }
    case 'feedback/message-delete':
      return {
        v: 1, op: 'delete', kind: 'message', id: `m:${sessionId}:${event.data.messageId}`, at: event.time,
        sessionId, seq: event.seq, deletedAt: event.time, messageId: event.data.messageId,
      }
    case 'feedback/record':
      return {
        v: 1, op: 'put', kind: 'session', id: `s:${sessionId}:${String(event.seq)}`, at: event.time,
        sessionId, seq: event.seq,
        ...(event.data.category === undefined ? {} : { category: event.data.category }),
        ...(event.data.text === undefined ? {} : { note: event.data.text }),
        createdAt: event.time,
        ...exchangeAt(log, event.seq),
      }
    default:
      return undefined
  }
}

/**
 * Every owned feedback event in a stored log, as ledger lines in log order.
 * @param log - the Session's complete stored log.
 * @returns one line per owned feedback event.
 */
export function ledgerLines(log: StoredLog): FeedbackLedgerLine[] {
  return log.events.flatMap((event) => {
    const line = ledgerLine(log, event)
    return line === undefined ? [] : [line]
  })
}
