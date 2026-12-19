/** Replay one model-free report publication as one Chat card. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import { readReportRecord } from '@deepseek-ai/dsh-experimental-luopan-report/records'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Published summary, reconstructed from the Session event. */
    'luopan-report': LuopanReportPublished
  }
}

/** A report is visible without a model turn or assistant message. */
export const reportDefinition: ConversationNodeDefinition<LuopanReportPublished> = {
  kind: 'luopan-report', target: 'chat',
  match: (event) => {
    const report = readReportRecord(event)
    return report === undefined ? null : { id: report.reportId, role: 'start' }
  },
  start: (_context, match) => {
    const report = readReportRecord(match.event)
    if (report === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan-report: unexpected event')
    return report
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
