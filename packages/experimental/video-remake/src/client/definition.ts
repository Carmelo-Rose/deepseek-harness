/** Project job status, operator replies, and the delivery message at its own session position. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { acceptsRemakeReply, decideRemakeStatus, readRemakeRecord, remakeRecordType } from '../record.ts'
import type { RemakeDeliveryRecord, RemakeRecord, RemakeReplyRecord, RemakeStatusRecord } from '../record.ts'

/** Folded state for the submitter's status card, combining current status and operator replies. */
export type RemakeStatusData = {
  /** Newest round by its first submitted event position. */
  readonly record: RemakeStatusRecord
  /** Replies across every round, kept in conversation order. */
  readonly replies: readonly RemakeReplyRecord[]
  /** Each distinct request round, newest round last. */
  readonly rounds: readonly RemakeRoundData[]
}

/** Latest accepted status for one request in the original conversation. */
export interface RemakeRoundData {
  readonly record: RemakeStatusRecord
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
  if (replies.some(item => item.jobId === next.jobId && item.replyId === next.replyId)) return replies
  return [...replies, next]
}

function rootJobId(job: RemakeRecord): string {
  return job.repair?.rootJobId ?? job.jobId
}

function withRound(rounds: readonly RemakeRoundData[], replies: readonly RemakeReplyRecord[]): RemakeStatusData {
  const last = rounds.at(-1)
  if (last === undefined) throw /* plain-error: withRound throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: status node has no submitted round')
  return { record: last.record, replies, rounds }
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
      const root = rootJobId(job)
      return { id: root, role: job.stage === 'submitted' && job.repair === undefined ? 'start' : 'update' }
    },
    start(_context, match) {
      const job = record(match.event)
      if (job === undefined || job.stage === 'reply') throw /* plain-error: start throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: matched event is missing its record')
      return withRound([{ record: job }], [])
    },
    update(context, match) {
      const job = record(match.event)
      if (job === undefined) return context.state
      const rounds = [...context.state.rounds]
      const index = rounds.findIndex(round => round.record.jobId === job.jobId)
      if (index < 0) {
        if (job.stage !== 'submitted' || job.repair === undefined || job.repair.rootJobId !== context.id) return context.state
        return withRound([...rounds, { record: job }], context.state.replies)
      }
      const round = rounds[index]
      if (round === undefined) return context.state
      if (job.stage === 'reply') {
        if (!acceptsRemakeReply(round.record, job)) return context.state
        return { ...context.state, replies: appendReply(context.state.replies, job) }
      }
      if (decideRemakeStatus(round.record, job) !== 'append') return context.state
      rounds[index] = { ...round, record: job }
      return withRound(rounds, context.state.replies)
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
      return { id: rootJobId(job), role: 'start' }
    },
    start(_context, match) {
      const job = record(match.event)
      if (job === undefined || job.stage !== 'delivered') throw /* plain-error: start throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: matched event is missing its delivery record')
      return job
    },
    update(context, match) {
      const job = record(match.event)
      if (job?.stage !== 'delivered') return context.state
      const currentVersion = context.state.deliveryVersion ?? 1
      const incomingVersion = job.deliveryVersion ?? 1
      return incomingVersion > currentVersion ? job : context.state
    },
    buildViewNode(context) {
      if (context.state === undefined || context.start === undefined) return null
      return {
        key: context.key, kind: 'video-remake-delivery', id: context.id, target: 'chat',
        anchorSeq: context.matches.at(-1)?.event.seq ?? context.start.event.seq,
        location: { kind: 'session' }, visibility: 'visible', data: context.state,
      }
    },
  }
}
