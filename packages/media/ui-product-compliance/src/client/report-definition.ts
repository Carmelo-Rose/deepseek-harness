/** Fold publication changes into one permanent Chat card per inspection report. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { CompliancePublished } from '@deepseek-ai/dsh-product-compliance/types'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** A published report summary, updated by its later lifecycle records. */
    'product-compliance': CompliancePublished
  }
}

/** One report identity remains one card across waiting, cancellation, and completion. */
export const reportDefinition: ConversationNodeDefinition<CompliancePublished> = {
  kind: 'product-compliance', target: 'chat',
  match: (event) => {
    if (event.type !== 'productCompliance/report-published') return null
    // The all-queued publication precedes job admission and its user message.
    if (event.data.state === 'running' && event.data.items?.every(item => item.state === 'queued')) return null
    return { id: event.data.reportId, role: 'start' }
  },
  start: (_context, match) => {
    if (match.event.type !== 'productCompliance/report-published') throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('compliance: unexpected publication')
    return match.event.data
  },
  update: (context, match) => match.event.type === 'productCompliance/report-published' ? match.event.data : context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.start === undefined || context.state === undefined) return null
    // The card is the Turn's product output: it stays outside the process disclosure that folds tool calls.
    return {
      key: context.key, kind: 'product-compliance', id: context.id, target: 'chat', anchorSeq: context.start.event.seq,
      location: context.start.location, visibility: 'visible', groupTree: 'turn', data: context.state,
    }
  },
}
