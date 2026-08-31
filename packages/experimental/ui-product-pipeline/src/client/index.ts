/**
 * Experimental browser entry for product-pipeline folder picking.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import productPipelineRemote from '@deepseek-ai/dsh-experimental-product-pipeline/remote'
import { ProductPipelineChip } from './ProductPipelineChip.tsx'
import {
  ProductPipelineDock,
  type ProductPipelineCandidateListing,
} from './ProductPipelineDock.tsx'
import { en, zh } from './locales.ts'
import { createProductPipelineStore } from './store.ts'

export type { ProductPipelineKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'productPipeline'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'sessions', 'locale']

/**
 * Mount the experimental Remote and register the chip plus folder picker.
 * @param ctx - browser client context.
 */
export function apply(ctx: Context): void {
  const store = createProductPipelineStore()
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-product-pipeline: dictionaries')
  void ctx.remote.$mount(productPipelineRemote)

  let cached: readonly ProductPipelineCandidate[] | null = null
  let inflight: Promise<readonly ProductPipelineCandidate[]> | null = null

  const fetchRemote = async (): Promise<readonly ProductPipelineCandidate[]> => {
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

  const listCandidates = async (force = false): Promise<readonly ProductPipelineCandidate[]> => {
    if (!force && cached !== null) return cached
    if (!force && inflight !== null) return inflight
    const pending = fetchRemote().then((candidates) => {
      cached = candidates
      return candidates
    })
    inflight = pending
    try {
      return await pending
    } finally {
      if (inflight === pending) inflight = null
    }
  }

  const listing: ProductPipelineCandidateListing = {
    listCandidates,
    getCachedCandidates: () => cached,
  }

  // Warm the cache so the first chip open is usually instant after boot.
  void listCandidates().catch(() => {
    // First-open fetch will surface the error in the dock.
  })

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'product-pipeline',
    locale: NS,
    store,
  }, ProductPipelineChip))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'product-pipeline',
    order: 40,
    locale: NS,
    store,
    inject: (_sessionId: SessionId) => listing,
  }, ProductPipelineDock))
}
