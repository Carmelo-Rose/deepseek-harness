/** Place a task once in its daily conversation and update it at delivery. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { operatorRecordSchema, operatorRecordType, type OperatorRecord } from '../operator-record.ts'

type Ready = Exclude<OperatorRecord, { stage: 'delivered' }>
type Delivered = Extract<OperatorRecord, { stage: 'delivered' }>
type OperatorCard = { readonly task: Ready; readonly delivery?: Delivered }

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Material and delivery controls for the assigned video remake operator. */
    'video-remake-operator': OperatorCard
  }
}

function record(event: { readonly type: string; readonly data: unknown; readonly ignorable?: true }): OperatorRecord | undefined {
  if (event.type !== operatorRecordType || event.ignorable !== true) return undefined
  return operatorRecordSchema.safeParse(event.data).data
}

/** Fold an operator's ready and delivered records into one task card. */
export const operatorDefinition: ConversationNodeDefinition<OperatorCard> = {
  kind: 'video-remake-operator', target: 'chat',
  match(event) {
    const job = record(event)
    return job === undefined ? null : { id: job.jobId, role: job.stage === 'delivered' ? 'update' : 'start' }
  },
  start(_context, match) {
    const job = record(match.event)
    if (job === undefined || job.stage === 'delivered') throw new Error('video-remake: missing operator task')
    return { task: job }
  },
  update(context, match) {
    const job = record(match.event)
    if (job?.stage === 'delivered') return { task: context.state.task, delivery: job }
    return job?.stage === 'ready' ? { task: job } : context.state
  },
  buildViewNode(context) {
    if (context.state === undefined || context.start === undefined) return null
    return {
      key: context.key, kind: 'video-remake-operator', id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
      location: { kind: 'session' }, visibility: 'visible', data: context.state,
    }
  },
}
