/** Project job status, operator replies, and the delivery message at its own session position. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { acceptsRemakeReply, decideRemakeStatus, readRemakeRecord, remakeRecordType } from '../record.ts'
import type { RemakeDeliveryRecord, RemakeRecord, RemakeReplyRecord, RemakeStatusRecord } from '../record.ts'

/** Folded state for the submitter's status card, combining current status and operator replies. */
export type RemakeStatusData = {
  readonly record: RemakeStatusRecord
  readonly replies: readonly RemakeReplyRecord[]
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Task status and operator replies at the point of submission. */
    'video-remake-status': RemakeStatusData
    /** Delivery notice with the final filename and its directory. */
    'video-remake-delivery': RemakeDeliveryRecord
  }
}

function record(event: { readonly type: string; readonly data: unknown; readonly ignorable?: true }): RemakeRecord | undefined {
  return event.type === remakeRecordType && event.ignorable === true ? readRemakeRecord(event.data) : undefined
}

function appendReply(replies: readonly RemakeReplyRecord[], next: RemakeReplyRecord): readonly RemakeReplyRecord[] {
  if (replies.some(item => item.replyId === next.replyId)) return replies
  return [...replies, next]
}

/** Build the status node definition that folds submission, operator replies, and settled delivery.
 * @returns the ordered log-to-card definition for `'video-remake-status'`.
 */
export function statusDefinition(): ConversationNodeDefinition<RemakeStatusData> {
  return {
    kind: 'video-remake-status', target: 'chat',
    match(event) {
      const job = record(event)
      if (job === undefined) return null
      return { id: job.jobId, role: job.stage === 'submitted' ? 'start' : 'update' }
    },
    start(_context, match) {
      const job = record(match.event)
      if (job === undefined || job.stage === 'reply') throw new Error('video-remake: matched event is missing its record')
      return { record: job, replies: [] }
    },
    update(context, match) {
      const job = record(match.event)
      if (job === undefined) return context.state
      if (job.stage === 'reply') return acceptsRemakeReply(context.state.record, job)
        ? { ...context.state, replies: appendReply(context.state.replies, job) }
        : context.state
      return decideRemakeStatus(context.state.record, job) === 'append' ? { ...context.state, record: job } : context.state
    },
    buildViewNode(context) {
      if (context.state === undefined || context.start === undefined) return null
      return {
        key: context.key, kind: 'video-remake-status', id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
        location: { kind: 'session' }, visibility: 'visible', data: context.state,
      }
    },
  }
}

/** Build the delivery receipt node definition triggered only by settled deliveries.
 * @returns the ordered log-to-card definition for `'video-remake-delivery'`.
 */
export function deliveryDefinition(): ConversationNodeDefinition<RemakeDeliveryRecord> {
  return {
    kind: 'video-remake-delivery', target: 'chat',
    match(event) {
      const job = record(event)
      if (job === undefined || job.stage !== 'delivered') return null
      return { id: job.jobId, role: 'start' }
    },
    start(_context, match) {
      const job = record(match.event)
      if (job === undefined || job.stage !== 'delivered') throw new Error('video-remake: matched event is missing its delivery record')
      return job
    },
    update(context, match) {
      const job = record(match.event)
      return job?.stage === 'delivered' ? job : context.state
    },
    buildViewNode(context) {
      if (context.state === undefined || context.start === undefined) return null
      return {
        key: context.key, kind: 'video-remake-delivery', id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
        location: { kind: 'session' }, visibility: 'visible', data: context.state,
      }
    },
  }
}
