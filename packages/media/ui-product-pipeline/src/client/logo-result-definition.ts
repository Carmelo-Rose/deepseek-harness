/** Durable logo-removal results stay in the conversation without a model turn. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One logo-removal batch and its per-image verdicts. */
    'logo-removal-result': LogoRemovalPublication
  }
}

/** One auto-submit event creates one result card, keyed by the batch id. */
export const logoResultDefinition: ConversationNodeDefinition<LogoRemovalPublication> = {
  kind: 'logo-removal-result', target: 'chat',
  match: event => event.type === 'productPipeline/logo-removal' ? { id: event.data.id, role: 'start' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'productPipeline/logo-removal') throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: unexpected logo result')
    return match.event.data
  },
  update: (context, match) => match.event.type === 'productPipeline/logo-removal' ? match.event.data : context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.start === undefined || context.state === undefined) return null
    return {
      key: context.key, kind: 'logo-removal-result', id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      visibility: 'visible', groupTree: 'turn', data: context.state,
    }
  },
}
