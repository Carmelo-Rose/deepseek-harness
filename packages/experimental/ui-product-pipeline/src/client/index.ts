/**
 * Experimental browser entry for product-pipeline folder picking.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline/client
 */

import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import productPipelineRemote from '@deepseek-ai/dsh-experimental-product-pipeline/remote'
import { ProductPipelineChip } from './ProductPipelineChip.tsx'
import { ProductPipelineDock } from './ProductPipelineDock.tsx'
import { createProductPipelineStore } from './store.ts'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'sessions']

/**
 * Mount the experimental Remote and register the chip plus folder picker.
 * @param ctx - browser client context.
 */
export function apply(ctx: ClientContext): void {
  const store = createProductPipelineStore()
  ctx.remote.$mount(productPipelineRemote)

  const listCandidates = async (): Promise<readonly ProductPipelineCandidate[]> => {
    const remoteProductPipeline = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
    const response = await remoteProductPipeline.listCandidates({})
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    const result = response.value
    if (!result.ok) {
      throw new Error(result.error.message)
    }
    return result.value.candidates
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'product-pipeline',
    store,
  }, ProductPipelineChip))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'product-pipeline',
    order: 40,
    store,
    inject: (_sessionId: SessionId) => ({
      listCandidates,
    }),
  }, ProductPipelineDock))
}
