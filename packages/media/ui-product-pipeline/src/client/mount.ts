/** Mount the generated Remote contribution and register the product-set composer chip. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-product-pipeline/types'
import type {
  ProductPipelineBrowseEntry, ProductPipelineCapabilities, ProductPipelineListCandidatesValue, ProductTemplateChoice,
  ProductTemplateUsage,
} from '@deepseek-ai/dsh-product-pipeline/types'
import type {} from '@deepseek-ai/dsh-product-pipeline/remote'
import {
  ProductPipelineChip,
  type ProductPipelineCandidateListing,
} from './ProductPipelineChip.tsx'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { startLogoRemoval } from './logo-entry.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { createProductPipelineStore } from './store.ts'
import { uploadOriginals } from './upload.ts'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { productResultDefinition } from './result-definition.ts'
import { ProductResultCard } from './ProductResultCard.tsx'
import { prefillProductRetry } from './retry.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'productPipeline'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'sessions', 'locale', 'conversation', 'uiConversation', 'uiWorkspace']

/**
 * Mount the experimental Remote and register the product-set composer chip.
 * @param ctx - browser client context.
 * @param contribution - generated Remote descriptors supplied by the built entry.
 * @returns Completes after the Remote contribution is mounted.
 */
export async function mountProductPipeline(ctx: Context, contribution: TypertRemoteContribution): Promise<void> {
  const recordUiAction = uiActionRecorderFrom(ctx)
  const store = createProductPipelineStore()
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-product-pipeline: dictionaries')
  const t = ctx.locale.bind(NS)
  await ctx.remote.$mount(contribution)
  ctx.effect(() => ctx.uiConversation.events.register(productResultDefinition), 'product-pipeline: result node')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'product-pipeline-result', locale: NS,
    inject: (sessionId: SessionId) => ({
      prefillRetry: (text: string): 'filled' | 'occupied' => {
        const scope = ctx.sessions.scope(sessionId)
        if (scope === undefined) return 'occupied'
        const input = ctx.conversation.input.for(scope)
        return prefillProductRetry(input.state.getSnapshot(), ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot(), text, {
          setDraft: (value) => { input.setDraft(value) }, focus: () => { input.focus() },
        })
      },
      readPreview: async (relativePath: string, signal: AbortSignal) => {
        const response = await fetch(`api/product-pipeline/preview?${new URLSearchParams({ relativePath })}`, { signal })
        if (!response.ok) throw new Error(`product-pipeline: preview HTTP ${response.status}`)
        const value: unknown = await response.json()
        if (typeof value !== 'object' || value === null || !('directory' in value) || typeof value.directory !== 'string'
          || !('files' in value) || !Array.isArray(value.files) || !value.files.every((file: unknown) => typeof file === 'string')) {
          throw new Error('product-pipeline: invalid preview response')
        }
        return { directory: value.directory, files: value.files }
      },
      previewHref: (relativePath: string, file: string): string => `api/product-pipeline/preview?${new URLSearchParams({ relativePath, file })}`,
      recordUiAction,
    }),
  }, ProductResultCard))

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

  const browseCached = new Map<string, readonly ProductPipelineBrowseEntry[]>()
  const browseInflight = new Map<string, Promise<readonly ProductPipelineBrowseEntry[]>>()
  const listBrowseRoot = async (label: string, relativePath: string, force = false): Promise<readonly ProductPipelineBrowseEntry[]> => {
    const key = `${label}\0${relativePath}`
    if (!force) {
      const previous = browseCached.get(key)
      if (previous !== undefined) return previous
    }
    const existing = browseInflight.get(key)
    if (existing !== undefined) return existing
    const pending = (async (): Promise<readonly ProductPipelineBrowseEntry[]> => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.listBrowseRoot({ label, relativePath })
      if (!response.ok) throw new Error(response.error.message)
      if (!response.value.ok) throw new Error(response.value.error.message)
      const entries = response.value.value.entries
      browseCached.set(key, entries)
      return entries
    })()
    browseInflight.set(key, pending)
    try {
      return await pending
    } finally {
      browseInflight.delete(key)
    }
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
    listTemplateUsage: async (): Promise<{ readonly counts: ReadonlyMap<string, number>; readonly aggregated: boolean }> => {
      const response = await remoteOf().templateUsage({})
      if (!response.ok) throw new Error(response.error.message)
      const rows: readonly ProductTemplateUsage[] = response.value
      return {
        counts: new Map(rows.map(row => [row.workflowId, row.useCount])),
        aggregated: rows.some(row => row.aggregated === true),
      }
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
    listBrowseRoot,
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
    // Menus that do not mount this entry (overflow, and the focused chip's
    // tool switch) read the label and the idle chip's status capsule from here.
    label: () => t('chip.label'),
    tag: () => t('chip.beta'),
    store,
    inject: (sessionId: SessionId) => ({
      ...listing,
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
      recordUiAction,
    }),
  }, ProductPipelineChip))
  void startLogoRemoval(ctx, t)
}
