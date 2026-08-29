/**
 * Source-safe product-pipeline browser registration and Remote mount lifecycle.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import { ProductPipelineChip } from './ProductPipelineChip.tsx'
import {
  ProductPipelineDock,
  type ProductPipelineCandidateListing,
} from './ProductPipelineDock.tsx'
import { createProductPipelineStore } from './store.ts'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'sessions']

/**
 * Mount one generated product-pipeline Remote contribution, then register the chip and folder picker.
 * @param ctx - browser client context.
 * @param contribution - generated product-pipeline descriptors selected by the browser entry.
 * @returns disposer that withdraws the Remote namespace after slot registrations.
 */
export async function mountProductPipelineUi(
  ctx: ClientContext,
  contribution: TypertRemoteContribution,
): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const store = createProductPipelineStore()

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
    store,
  }, ProductPipelineChip))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'product-pipeline',
    order: 40,
    store,
    inject: (_sessionId: SessionId) => listing,
  }, ProductPipelineDock))

  return async () => {
    await disposeRemote()
  }
}
