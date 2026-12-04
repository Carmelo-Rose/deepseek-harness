/** Project job status and the delivery message at its own session position. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { readRemakeRecord, remakeRecordType } from '../record.ts'
import type { RemakeRecord } from '../record.ts'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Task status at the point of submission. */
    'video-remake-status': RemakeRecord
    /** Delivery notice with the final filename and its directory. */
    'video-remake-delivery': RemakeRecord
  }
}

function record(event: { readonly type: string; readonly data: unknown; readonly ignorable?: true }): RemakeRecord | undefined {
  return event.type === remakeRecordType && event.ignorable === true ? readRemakeRecord(event.data) : undefined
}

/** Build one session node definition for either the job or its delivery notice.
 * @param kind - registered chat node kind.
 * @returns the ordered log-to-card definition.
 */
export function definitionFor(kind: 'video-remake-status' | 'video-remake-delivery'): ConversationNodeDefinition<RemakeRecord> {
  return {
    kind, target: 'chat',
    match(event) {
      const job = record(event)
      if (job === undefined || (kind === 'video-remake-delivery' && job.stage !== 'delivered')) return null
      return { id: job.jobId, role: kind === 'video-remake-status' && job.stage === 'delivered' ? 'update' : 'start' }
    },
    start(_context, match) {
      const job = record(match.event)
      if (job === undefined) throw new Error('video-remake: matched event is missing its record')
      return job
    },
    update(context, match) { return record(match.event) ?? context.state },
    buildViewNode(context) {
      if (context.state === undefined || context.start === undefined) return null
      return {
        key: context.key, kind, id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
        location: { kind: 'session' }, visibility: 'visible', data: context.state,
      }
    },
  }
}
