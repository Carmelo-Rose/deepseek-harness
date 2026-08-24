import type {
  ChatConversationViewNode, ConversationLocation, ConversationNodeContext,
  ConversationNodeDefinition,
} from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type {
  ProductPipelineJobEndEventData,
  ProductPipelineJobId,
  ProductPipelineJobStartEventData,
  ProductPipelineJobStatus,
} from '@deepseek-ai/dsh-experimental-product-pipeline/types'

/** Keyed Chat payload for one product-pipeline job. */
export interface ProductPipelineJobChatData {
  readonly jobId: ProductPipelineJobId
  readonly relativePath: string
  readonly workflowId: string
  readonly status: 'running' | ProductPipelineJobStatus
  readonly publishedRoot?: string
  readonly failedSlotCount?: number
  readonly error?: string
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ChatNodeDataMap {
    /** Product-set background job. */
    'product-pipeline-job': ProductPipelineJobChatData
  }
}

type ProductPipelineJobEventData = ProductPipelineJobStartEventData | ProductPipelineJobEndEventData

interface ProductPipelineJobState {
  readonly data: ProductPipelineJobEventData
  readonly ended: boolean
}

function payloadOf(event: { readonly type: string; readonly data: unknown }): ProductPipelineJobEventData | undefined {
  if (event.type !== 'productPipeline/job-start' && event.type !== 'productPipeline/job-end') return undefined
  return event.data as ProductPipelineJobEventData
}

function locationOf(context: ConversationNodeContext): ConversationLocation {
  return context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' }
}

function viewData(jobId: ProductPipelineJobId, state: ProductPipelineJobState): ProductPipelineJobChatData {
  const { data } = state
  if (!state.ended) {
    return {
      jobId,
      relativePath: data.relativePath,
      workflowId: data.workflowId,
      status: 'running',
    }
  }
  const ended = data as ProductPipelineJobEndEventData
  return {
    jobId,
    relativePath: ended.relativePath,
    workflowId: ended.workflowId,
    status: ended.status,
    ...ended.publishedRoot === undefined ? {} : { publishedRoot: ended.publishedRoot },
    failedSlotCount: ended.failedSlotCount,
    ...ended.error === undefined ? {} : { error: ended.error },
  }
}

/** Product-pipeline Conversation Node: one start and one terminal end event. */
export const productPipelineJobDefinition: ConversationNodeDefinition<ProductPipelineJobState> = {
  kind: 'product-pipeline-job',
  target: 'chat',
  match: (event) => {
    const data = payloadOf(event)
    if (data === undefined) return null
    return { id: String(data.jobId), role: event.type === 'productPipeline/job-start' ? 'start' : 'update' }
  },
  start: (_context, match) => {
    const data = payloadOf(match.event)
    if (data === undefined) throw new Error('product-pipeline-job: start match is not a product-pipeline event')
    return { data, ended: false }
  },
  update: (context, match) => {
    const data = payloadOf(match.event)
    return data === undefined ? context.state : { data, ended: match.event.type === 'productPipeline/job-end' }
  },
  buildViewNode: (context): ChatConversationViewNode | null => {
    const state = context.state
    const first = context.start ?? context.matches[0]
    if (state === undefined || first === undefined) return null
    const jobId = payloadOf(first.event)?.jobId
    if (jobId === undefined) return null
    return {
      key: context.key,
      kind: 'product-pipeline-job',
      id: context.id,
      target: 'chat',
      anchorSeq: first.event.seq,
      location: locationOf(context),
      visibility: 'visible',
      data: viewData(jobId, state),
    }
  },
}
