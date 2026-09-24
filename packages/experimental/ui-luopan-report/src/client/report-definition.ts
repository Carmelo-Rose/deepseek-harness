/** Replay one model-free report publication as one Chat card. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Published summary, reconstructed from the Session event. */
    'luopan-report': LuopanReportPublished
  }
}

/** A report is visible without a model turn or assistant message. */
export const reportDefinition: ConversationNodeDefinition<LuopanReportPublished> = {
  kind: 'luopan-report', target: 'chat',
  match: event => event.type === 'luopan/report-published' ? { id: event.data.reportId, role: 'start' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'luopan/report-published') throw new Error('luopan-report: unexpected event')
    return match.event.data
  },
  update: context => context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.start === undefined || context.state === undefined) return null
    return {
      key: context.key, kind: 'luopan-report', id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      visibility: 'visible', data: context.state,
    }
  },
}
