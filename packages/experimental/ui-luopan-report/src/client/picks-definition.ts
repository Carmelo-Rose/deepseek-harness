/** Replay one model-free recommendation publication as one Chat card. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanPicksPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import { readPicksRecord } from '@deepseek-ai/dsh-experimental-luopan-report/records'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Published pick-card header, reconstructed from the Session event; rows load on render. */
    'luopan-picks': LuopanPicksPublished
  }
}

/** A recommendation card is visible without a model turn or assistant message. */
export const picksDefinition: ConversationNodeDefinition<LuopanPicksPublished> = {
  kind: 'luopan-picks', target: 'chat',
  match: (event) => {
    const picks = readPicksRecord(event)
    return picks?.source === 'grok' ? { id: picks.pickId, role: 'start' } : null
  },
  start: (_context, match) => {
    const picks = readPicksRecord(match.event)
    if (picks === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan-picks: unexpected event')
    return picks
  },
  update: context => context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.start === undefined || context.state === undefined) return null
    return {
      key: context.key, kind: 'luopan-picks', id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      visibility: 'visible', data: context.state,
    }
  },
}
