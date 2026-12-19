/** Durable product-set outcomes remain visible without a model-written completion message. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ProductPipelineJobSettledEventData } from '@deepseek-ai/dsh-product-pipeline/types'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Independently settled deliverables and source-specific failures. */
    'product-pipeline-result': ProductPipelineJobSettledEventData
  }
}

/** One terminal event creates one result card, keyed by the persistent job identity. */
export const productResultDefinition: ConversationNodeDefinition<ProductPipelineJobSettledEventData> = {
  kind: 'product-pipeline-result', target: 'chat',
  match: event => event.type === 'productPipeline/job-settled' ? { id: event.data.jobId, role: 'start' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'productPipeline/job-settled') throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: unexpected result event')
    return match.event.data
  },
  update: (context, match) => match.event.type === 'productPipeline/job-settled' ? match.event.data : context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.start === undefined || context.state === undefined) return null
    return {
      key: context.key, kind: 'product-pipeline-result', id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      visibility: 'visible', groupTree: 'turn', data: context.state,
    }
  },
}
