/** Durable external completion admission and inbox delivery reservations. @module @deepseek-ai/dsh-tool-jobs/completion */

import { MessageId } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { JobId as JobIdType } from '@deepseek-ai/dsh-jobs'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Stable external completion-notice identities already admitted to model history. */
    jobCompletionNotices: readonly MessageId[]
    /** Queued notices and claims awaiting model admission in the current turn. */
    jobCompletionDelivery: CompletionDeliveryState
  }
}

/** Minimal inbox identities and unadmitted completion claims reconstructed from Session events. */
export interface CompletionDeliveryState {
  readonly 'next-turn': readonly { readonly id: MessageId; readonly completion: boolean }[]
  readonly 'next-step': readonly { readonly id: MessageId; readonly completion: boolean }[]
  readonly claimed: readonly MessageId[]
}

const noticePrefix = 'job-completion:'

/**
 * Identify one external job's completion notice across enqueue and restart.
 * @param id - stable job identity.
 * @returns the notice's stable message identity.
 */
export function completionMessageId(id: JobIdType): MessageId {
  return MessageId(`${noticePrefix}${id}`)
}

/**
 * Recognize a stable job notice without interpreting its display text.
 * @param message - identified model input.
 * @returns its job identity, or undefined for other messages.
 */
export function completionJobId(message: UserMessage): JobIdType | undefined {
  if (message.source.kind !== 'tool-jobs' || !message.id.startsWith(noticePrefix)) return undefined
  return JobId(message.id.slice(noticePrefix.length))
}

/** Fold of model-admitted notices, independent of pending inbox insertions or cancellations. */
export const completionNoticeProjection = {
  key: 'jobCompletionNotices',
  stateSchema: z.array(z.string().transform(MessageId)).readonly(),
  init: (): readonly MessageId[] => [],
  apply(state, event) {
    if (event.type !== 'user/message' || completionJobId(event.data) === undefined || state.includes(event.data.id)) return state
    return [...state, event.data.id]
  },
  stateVersion: 1,
} satisfies ProjectionDefinition<'jobCompletionNotices'>

const deliveryEntrySchema = z.object({ id: z.string().transform(MessageId), completion: z.boolean() }).readonly()

/** Reserve notices through the inbox claim-to-admission interval; failed turns release their claims. */
export const completionDeliveryProjection = {
  key: 'jobCompletionDelivery',
  stateSchema: z.object({
    'next-turn': z.array(deliveryEntrySchema).readonly(),
    'next-step': z.array(deliveryEntrySchema).readonly(),
    claimed: z.array(z.string().transform(MessageId)).readonly(),
  }).readonly(),
  init: (): CompletionDeliveryState => ({ 'next-turn': [], 'next-step': [], claimed: [] }),
  apply(state, event) {
    if (event.type === 'agent/inbox/spliced') {
      const splice = event.data
      const previous = state[splice.target]
      const removed = previous.slice(splice.start, splice.start + (splice.removedCount ?? 0))
      const claimed = new Set(state.claimed)
      for (const entry of removed) {
        if (!entry.completion) continue
        if (splice.outcome === 'canceled') claimed.delete(entry.id)
        else claimed.add(entry.id)
      }
      const next = previous.toSpliced(splice.start, splice.removedCount ?? 0,
        ...splice.inserted.map(message => ({ id: message.id, completion: completionJobId(message) !== undefined })))
      return { ...state, [splice.target]: next, claimed: [...claimed] }
    }
    if (event.type === 'user/message' && completionJobId(event.data) !== undefined) {
      return { ...state, claimed: state.claimed.filter(id => id !== event.data.id) }
    }
    if (event.type === 'turn/end' && state.claimed.length > 0) return { ...state, claimed: [] }
    return state
  },
  stateVersion: 1,
} satisfies ProjectionDefinition<'jobCompletionDelivery'>
