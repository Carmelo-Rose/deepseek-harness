/** Durable acknowledgement of external job notices admitted to model-visible Session history. */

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
  }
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
