/** Place a task once in its daily conversation and update it on replies and delivery. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  decideOperatorRecord, operatorRecordSchema, operatorRecordType, type OperatorRecord, type OperatorReply, type OperatorTaskRecord,
} from '../operator-record.ts'

type Delivered = Extract<OperatorRecord, { stage: 'delivered' }>
/** State folded for one operator job card, including optional delivery and reply messages. */
export type OperatorCardState = {
  readonly task: OperatorTaskRecord
  readonly delivery?: Delivered
  readonly rejected?: true
  readonly cancelled?: true
  readonly replies: readonly OperatorReply[]
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Material, reply, and delivery controls for the assigned video remake operator. */
    'video-remake-operator': OperatorCardState
  }
}

function record(event: { readonly type: string; readonly data: unknown; readonly ignorable?: true }): OperatorRecord | undefined {
  if (event.type !== operatorRecordType || event.ignorable !== true) return undefined
  return operatorRecordSchema.safeParse(event.data).data
}

function appendReply(replies: readonly OperatorReply[], next: OperatorReply): readonly OperatorReply[] {
  if (replies.some(item => item.replyId === next.replyId)) return replies
  return [...replies, next]
}

/** Fold an operator's ready, reply, and delivered records into one task card. */
export const operatorDefinition: ConversationNodeDefinition<OperatorCardState> = {
  kind: 'video-remake-operator', target: 'chat',
  match(event) {
    const job = record(event)
    if (job === undefined) return null
    const role = job.stage === 'ready' || job.stage === 'waiting' ? 'start' : 'update'
    return { id: job.jobId, role }
  },
  start(_context, match) {
    const job = record(match.event)
    if (job?.stage !== 'waiting' && job?.stage !== 'ready') {
      throw /* plain-error: start throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: missing operator task')
    }
    return { task: job, replies: [] }
  },
  update(context, match) {
    const job = record(match.event)
    if (job === undefined) return context.state
    const state = context.state
    if (decideOperatorRecord([state.task], job) !== 'append') return state
    if (job.stage === 'reply') return { ...state, replies: appendReply(state.replies, job) }
    if (state.delivery !== undefined || state.rejected === true || state.cancelled === true) return state
    if (job.stage === 'waiting' || job.stage === 'ready') {
      return { ...state, task: job }
    }
    if (job.stage === 'delivered') return { ...state, delivery: job }
    return job.stage === 'rejected' ? { ...state, rejected: true } : { ...state, cancelled: true }
  },
  buildViewNode(context) {
    if (context.state === undefined || context.start === undefined) return null
    return {
      key: context.key, kind: 'video-remake-operator', id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
      location: { kind: 'session' }, visibility: 'visible', data: context.state,
    }
  },
}
