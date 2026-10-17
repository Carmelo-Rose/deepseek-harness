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
  ProductPipelineCapabilities, ProductPipelineListCandidatesValue, ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
import productPipelineRemote from '@deepseek-ai/dsh-product-pipeline/remote'
import {
  ProductPipelineChip,
  type ProductPipelineCandidateListing,
} from './ProductPipelineChip.tsx'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { en, zh } from './locales.ts'
import { createProductPipelineStore } from './store.ts'
import { uploadOriginals } from './upload.ts'
import type { TemplateAuthoringApi } from './TemplateAuthoringPage.tsx'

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

  const cached = new Map<string, ProductPipelineListCandidatesValue>()
  const inflight = new Map<string, Promise<ProductPipelineListCandidatesValue>>()
  let templates: readonly ProductTemplateChoice[] | null = null
  let templatePending: Promise<readonly ProductTemplateChoice[]> | null = null
  let capabilities: Promise<ProductPipelineCapabilities> | null = null
  const remoteOf = (): TypertRemoteNamespace<'productPipeline'> =>
    ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>

  const fetchRemote = async (browseFolder?: string): Promise<ProductPipelineListCandidatesValue> => {
    const remoteProductPipeline = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
    const response = await remoteProductPipeline.listCandidates(browseFolder === undefined ? {} : { browseFolder })
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    const result = response.value
    if (!result.ok) {
      throw new Error(result.error.message)
    }
    return result.value
  }

  const listCandidates = async (force = false, browseFolder?: string): Promise<ProductPipelineListCandidatesValue> => {
    const key = browseFolder ?? ''
    const previous = cached.get(key)
    if (!force && previous !== undefined) return previous
    const existing = inflight.get(key)
    if (existing !== undefined) return existing
    const pending = fetchRemote(browseFolder).then((catalog) => {
      cached.set(key, catalog)
      return catalog
    })
    inflight.set(key, pending)
    try {
      return await pending
    } finally {
      inflight.delete(key)
    }
  }

  const listing: ProductPipelineCandidateListing = {
    templateAuthoring: {
      list: async () => {
        const response = await remoteOf().templateDrafts({})
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
      create: async (request) => {
        const response = await remoteOf().createTemplateDraft(request)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
      update: async (request) => {
        const response = await remoteOf().updateTemplateDraft(request)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
      submit: async (request) => {
        const response = await remoteOf().submitTemplateDraft(request)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
      preview: async (request) => {
        const response = await remoteOf().previewTemplatePage(request)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
      resume: async (request) => {
        const response = await remoteOf().resumeTemplateDraft(request)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      },
    } satisfies TemplateAuthoringApi,
    parameterHistory: async (request) => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.parameterHistory(request)
      if (!response.ok) throw new Error(response.error.message)
      return response.value
    },
    saveParameters: async (request) => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.saveParameters(request)
      if (!response.ok) throw new Error(response.error.message)
      return response.value
    },
    listTemplates: async (force = false): Promise<readonly ProductTemplateChoice[]> => {
      if (!force && templates !== null) return templates
      if (templatePending !== null) return templatePending
      const pending = (async (): Promise<readonly ProductTemplateChoice[]> => {
        const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
        const response = await remote.listTemplates({})
        if (!response.ok) throw new Error(response.error.message)
        if (!response.value.ok) throw new Error(response.value.error.message)
        templates = response.value.value.templates
        return templates
      })()
      templatePending = pending
      try {
        return await pending
      } finally {
        templatePending = null
      }
    },
    listCandidates,
    getCachedCandidates: (browseFolder?: string) => cached.get(browseFolder ?? '') ?? null,
    capabilities: () => {
      capabilities ??= Promise.resolve().then(() => remoteOf().capabilities({})).then((response) => {
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      })
      // A failed read is retried on the next panel open instead of cached.
      capabilities.catch(() => { capabilities = null })
      return capabilities
    },
    uploadOriginals: async (code, files, onProgress) => {
      const upload = (await listing.capabilities()).upload
      if (upload === null) throw new Error('product-pipeline: uploads are not enabled')
      return await uploadOriginals(upload, code, files, {
        post: (url, file) => fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        }),
        commit: async (request) => {
          const response = await remoteOf().commitUpload(request)
          if (!response.ok) throw new Error(response.error.message)
          if (!response.value.ok) throw new Error(response.value.error.message)
          return response.value.value.relativePath
        },
        discard: async (request) => {
          const response = await remoteOf().discardUpload(request)
          if (!response.ok) throw new Error(response.error.message)
        },
      }, onProgress)
    },
  }

  // Configured folder navigation does not scan the shared drive.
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
