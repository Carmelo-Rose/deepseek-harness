/**
 * Experimental browser entry for product-pipeline folder picking.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-product-pipeline/types'
import type {
  ProductPipelineCandidate, ProductPipelineResolveCategoryValue, ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
import productPipelineRemote from '@deepseek-ai/dsh-product-pipeline/remote'
import {
  ProductPipelineChip,
  type ProductPipelineCandidateListing,
} from './ProductPipelineChip.tsx'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { en, zh } from './locales.ts'
import { createProductPipelineStore } from './store.ts'

export type { ProductPipelineKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'productPipeline'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'sessions', 'locale', 'conversation']

/**
 * Mount the experimental Remote and register the product-set composer chip.
 * @param ctx - browser client context.
 * @returns Completes after the Remote contribution is mounted.
 */
export async function apply(ctx: Context): Promise<void> {
  const store = createProductPipelineStore()
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-product-pipeline: dictionaries')
  const t = ctx.locale.bind(NS)
  await ctx.remote.$mount(productPipelineRemote)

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
    listTemplates: async (): Promise<readonly ProductTemplateChoice[]> => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.listTemplates({})
      if (!response.ok) throw new Error(response.error.message)
      if (!response.value.ok) throw new Error(response.value.error.message)
      return response.value.value.templates
    },
    // Not cached here: the Host already serves a remembered verdict without a
    // vendor call, and it is the only side that can tell a stale one from a
    // fresh one.
    resolveCategory: async (relativePath: string): Promise<ProductPipelineResolveCategoryValue> => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.resolveCategory({ relativePath })
      if (!response.ok) throw new Error(response.error.message)
      if (!response.value.ok) throw new Error(response.value.error.message)
      return response.value.value
    },
    listCandidates,
    getCachedCandidates: () => cached,
  }

  // Warm the cache so the first picker open is usually instant after boot.
  void listCandidates().catch(() => {
    // First-open fetch will surface the error in the picker menu.
  })

  const toolRoster = ctx.conversation.composerToolRoster()
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: PRODUCT_PIPELINE_TOOL_ID,
    order: 40,
    locale: NS,
    // The tool row names this entry in menus that do not mount it (overflow,
    // and the focused chip's tool switch), so the label is required.
    label: () => t('chip.label'),
    store,
    inject: (sessionId: SessionId) => ({
      ...listing,
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
    }),
  }, ProductPipelineChip))
}
