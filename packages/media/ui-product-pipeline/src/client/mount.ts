/** Mount the generated Remote contribution and register the product-set composer chip. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-product-pipeline/types'
import type {
  ProductPipelineBrowseEntry, ProductPipelineCapabilities, ProductPipelineListCandidatesValue, ProductTemplateChoice,
  ProductTemplateUsage,
} from '@deepseek-ai/dsh-product-pipeline/types'
import type {} from '@deepseek-ai/dsh-product-pipeline/remote'
import type { ProductReleaseExperience, ProductPipelineReleaseRequest, ReleaseExperience } from './release-experience.ts'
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

const EXAMPLE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** Select the first detail-inclusive range supported by one release template. */
function detailRange(template: ProductTemplateChoice): 'images' | 'all' | undefined {
  if (template.supportedRanges.includes('images')) return 'images'
  if (template.supportedRanges.includes('all')) return 'all'
  return undefined
}

/** Load one publisher-provided same-origin image before creating a Session. */
async function fetchExampleImage(imageUrl: string, signal?: AbortSignal): Promise<File> {
  const url = new URL(imageUrl, window.location.href)
  if (url.origin !== window.location.origin || /^[a-z][a-z\d+.-]*:/iu.test(imageUrl) || imageUrl.startsWith('//')) {
    throw /* plain-error: fetchExampleImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: example image URL must be same-origin and relative')
  }
  const response = await fetch(imageUrl, { mode: 'same-origin', ...(signal === undefined ? {} : { signal }) })
  if (!response.ok) throw /* plain-error: fetchExampleImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: example image request failed with HTTP ${response.status}`)
  const blob = await response.blob()
  const extension = url.pathname.split('.').at(-1)?.toLowerCase()
  const byExtension: Readonly<Record<string, string>> = {
    gif: 'image/gif', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  }
  // A generic type does not identify the image; the same-origin extension does.
  const declared = blob.type.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const generic = declared === '' || declared === 'text/plain' || declared === 'application/octet-stream'
  const type = generic ? byExtension[extension ?? ''] : declared
  if (type === undefined || !EXAMPLE_IMAGE_TYPES.has(type)) {
    throw /* plain-error: fetchExampleImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: example image must be PNG, JPEG, WebP, or GIF')
  }
  const name = url.pathname.split('/').at(-1) || 'product-example'
  return new File([blob], name, { type })
}

/** Throw the caller's cancellation reason or a stable AbortError. */
function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw signal.reason ?? new DOMException('The release action was cancelled', 'AbortError')
}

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
  const readColors: NonNullable<ProductPipelineCandidateListing['readColors']> = async (request) => {
    const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
    const response = await remote.colorOptions(request)
    if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
    return response.value
  }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'product-pipeline-result', locale: NS,
    inject: (sessionId: SessionId) => ({
      readColors,
      redo: async (relativePath: string, sourceJobId: string, redoFile: string,
        colors: import('@deepseek-ai/dsh-product-pipeline/types').ProductColors) => {
        const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
        const response = await remote.start({ sessionId, relativePath, workflowId: 'reuse', sourceJobId, redoFile, colors })
        if (!response.ok || !response.value.ok) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: redo unavailable')
      },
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
        if (!response.ok) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: preview HTTP ${response.status}`)
        const value: unknown = await response.json()
        if (typeof value !== 'object' || value === null || !('directory' in value) || typeof value.directory !== 'string'
          || !('files' in value) || !Array.isArray(value.files) || !value.files.every((file: unknown) => typeof file === 'string')) {
          throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid preview response')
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

  const fetchRemote = async (
    browseFolder?: string, query?: string, cursor?: string, refresh = false,
  ): Promise<ProductPipelineListCandidatesValue> => {
    const remoteProductPipeline = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
    const response = await remoteProductPipeline.listCandidates({
      ...(refresh ? { refresh: true } : {}),
      ...(browseFolder === undefined ? {} : { browseFolder }),
      ...(query === undefined || query === '' ? {} : { query }),
      ...(cursor === undefined ? {} : { cursor }),
    })
    if (!response.ok) {
      throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
    }
    const result = response.value
    if (!result.ok) {
      throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.message)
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
      if (!response.ok) {
        throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
      }
      if (!response.value.ok) {
        throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.value.error.message)
      }
      const entries = response.value.value.entries
      if (!response.value.value.revalidate) browseCached.set(key, entries)
      return entries
    })()
    browseInflight.set(key, pending)
    try {
      return await pending
    } finally {
      browseInflight.delete(key)
    }
  }

  const listCandidates = async (
    force = false, browseFolder?: string, query?: string, cursor?: string,
  ): Promise<ProductPipelineListCandidatesValue> => {
    if (cursor !== undefined) return await fetchRemote(browseFolder, query, cursor)
    const key = `${browseFolder ?? ''}\0${query ?? ''}`
    const previous = cached.get(key)
    if (!force && previous !== undefined) return previous
    const existing = inflight.get(key)
    if (existing !== undefined) return existing
    const pending = fetchRemote(browseFolder, query, undefined, force).then((catalog) => {
      if (catalog.indexVersion === undefined) {
        cached.set(key, catalog)
        if (query === undefined || query === '') cached.set(browseFolder ?? '', catalog)
      } else {
        // Public pages recheck current access on every request, even when the
        // directory version and the visible rows have not changed.
        cached.delete(key)
        if (query === undefined || query === '') cached.delete(browseFolder ?? '')
      }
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
    readColors,
    parameterHistory: async (request) => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.parameterHistory(request)
      if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
      return response.value
    },
    saveParameters: async (request) => {
      const remote = ctx.get('remote.productPipeline') as TypertRemoteNamespace<'productPipeline'>
      const response = await remote.saveParameters(request)
      if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
      return response.value
    },
    listTemplateUsage: async (): Promise<{ readonly counts: ReadonlyMap<string, number>; readonly aggregated: boolean }> => {
      const response = await remoteOf().templateUsage({})
      if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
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
        if (!response.ok) {
          throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
        }
        if (!response.value.ok) {
          throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.value.error.message)
        }
        const result = response.value.value
        if (!result.revalidate) templates = result.templates
        return result.templates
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
    getCachedCandidates: (browseFolder?: string) => cached.get(`${browseFolder ?? ''}\0`) ?? cached.get(browseFolder ?? '') ?? null,
    capabilities: () => {
      capabilities ??= Promise.resolve().then(() => remoteOf().capabilities({})).then((response) => {
        if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
        return response.value
      })
      // A failed read is retried on the next panel open instead of cached.
      capabilities.catch(() => { capabilities = null })
      return capabilities
    },
    uploadOriginals: async (code, files, onProgress) => {
      const upload = (await listing.capabilities()).upload
      if (upload === null) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: uploads are not enabled')
      return await uploadOriginals(upload, code, files, {
        post: (url, file) => fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        }),
        commit: async (request) => {
          const response = await remoteOf().commitUpload(request)
          if (!response.ok) {
            throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
          }
          if (!response.value.ok) {
            throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.value.error.message)
          }
          return response.value.value.relativePath
        },
        discard: async (request) => {
          const response = await remoteOf().discardUpload(request)
          if (!response.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(response.error.message)
        },
      }, onProgress)
    },
  }

  const releaseHandlers = new Map<SessionId, (request: ProductPipelineReleaseRequest) => void>()
  const pendingReleaseRequests = new Map<SessionId, ProductPipelineReleaseRequest>()
  let releaseServiceDisposed = false
  const releaseEntryActive = (): boolean => !releaseServiceDisposed
  const registerReleaseHandler = (sessionId: SessionId, handler: (request: ProductPipelineReleaseRequest) => void): (() => void) => {
    releaseHandlers.set(sessionId, handler)
    const pending = pendingReleaseRequests.get(sessionId)
    if (pending !== undefined) {
      pendingReleaseRequests.delete(sessionId)
      handler(pending)
    }
    return () => {
      if (releaseHandlers.get(sessionId) === handler) releaseHandlers.delete(sessionId)
    }
  }
  const dispatchReleaseRequest = (sessionId: SessionId, request: ProductPipelineReleaseRequest): void => {
    const handler = releaseHandlers.get(sessionId)
    if (handler === undefined) {
      pendingReleaseRequests.set(sessionId, request)
      ctx.conversation.toolFocus.set(sessionId, PRODUCT_PIPELINE_TOOL_ID)
    }
    else handler(request)
  }
  const templateForReleaseAction = async (action: Exclude<ReleaseExperience, { readonly kind: 'open' }>): Promise<{
    readonly template: ProductTemplateChoice
    readonly range: 'images' | 'all'
  } | undefined> => {
    const template = (await listing.listTemplates()).find(item => item.workflowId === action.templateId)
    if (template === undefined) return undefined
    const range = detailRange(template)
    return range === undefined ? undefined : { template, range }
  }
  const releaseActionStillCurrent = (expected: SessionId | undefined, signal?: AbortSignal): void => {
    throwIfAborted(signal)
    if (releaseServiceDisposed) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: release entry is no longer active')
    if (ctx.uiWorkspace.currentSessionId() !== expected) {
      throw new DOMException('The selected Session changed before the release action completed', 'AbortError')
    }
  }

  const releaseExperience: ProductReleaseExperience = {
    available: (action: ReleaseExperience): boolean => {
      if (releaseServiceDisposed) return false
      if (action.kind === 'open' || templates === null) return true
      const template = templates.find(item => item.workflowId === action.templateId)
      return template !== undefined && detailRange(template) !== undefined
    },
    resolveAvailable: async (action: ReleaseExperience): Promise<boolean> => {
      if (releaseServiceDisposed) return false
      if (action.kind === 'open') return true
      try {
        const selected = await templateForReleaseAction(action)
        return releaseEntryActive() && selected !== undefined
      } catch {
        return false
      }
    },
    launch: async (action: ReleaseExperience, signal?: AbortSignal): Promise<void> => {
      const originalSessionId = ctx.uiWorkspace.currentSessionId()
      releaseActionStillCurrent(originalSessionId, signal)
      let selectedTemplate: { readonly template: ProductTemplateChoice; readonly range: 'images' | 'all' } | undefined
      if (action.kind !== 'open') {
        selectedTemplate = await templateForReleaseAction(action)
        releaseActionStillCurrent(originalSessionId, signal)
        if (selectedTemplate === undefined) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: release template is unavailable: ${action.templateId}`)
      }

      // Fetch before creating the fresh Session so a bad announcement URL does
      // not leave an empty, unopenable conversation behind.
      const exampleFile = action.kind === 'example' ? await fetchExampleImage(action.imageUrl, signal) : undefined
      releaseActionStillCurrent(originalSessionId, signal)
      let prompt: string | undefined
      if (action.kind === 'example' && selectedTemplate !== undefined) {
        prompt = [
          t('prompt.example'),
          t('prompt.range', { label: t(`range.${selectedTemplate.range}`), range: selectedTemplate.range }),
          t('prompt.template', { name: selectedTemplate.template.name[t('template.language') === 'zh' ? 'zh' : 'en'],
            workflowId: selectedTemplate.template.workflowId }),
          t('prompt.parameters', { parameters: JSON.stringify(action.parameters) }),
        ].join('\n')
      } else {
        prompt = undefined
      }
      const currentScope = action.kind === 'example' || originalSessionId === undefined
        ? undefined : ctx.sessions.scope(originalSessionId)
      let sessionId: SessionId | undefined = currentScope === undefined ? undefined : originalSessionId
      if (currentScope !== undefined && sessionId === undefined) {
        throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: current release Session identity is unavailable')
      }
      if (sessionId === undefined) {
        releaseActionStillCurrent(originalSessionId, signal)
        const created = await ctx.uiWorkspace.startSession(undefined, {
          fresh: true,
          ...(prompt === undefined ? {} : { prompt }),
        })
        if (created === undefined) {
          throw new DOMException('The release Session was superseded before it opened', 'AbortError')
        }
        releaseActionStillCurrent(created, signal)
        sessionId = created
      }

      const scope = ctx.sessions.scope(sessionId)
      if (scope === undefined) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: release Session is no longer available')
      if (exampleFile !== undefined) {
        const attachments = ctx.conversation.createDrafts(sessionId, [exampleFile])
        const images = attachments.filter(attachment => attachment.kind === 'image')
        if (images.length !== 1) {
          ctx.conversation.releaseDraftAttachments(attachments)
          throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: release example did not create an image attachment')
        }
        try {
          releaseActionStillCurrent(sessionId, signal)
          if (!ctx.conversation.input.for(scope).addAttachments(images.map(attachment => attachment.id))) {
            throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: release example could not be added to the composer')
          }
        } catch (error: unknown) {
          ctx.conversation.releaseDraftAttachments(attachments)
          throw error
        }
      }

      const request: ProductPipelineReleaseRequest = action.kind === 'open'
        ? { kind: 'open' }
        : (() => {
          if (selectedTemplate === undefined) throw /* plain-error: mountProductPipeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: release template could not be resolved')
          return action.kind === 'template'
            ? { kind: 'template', templateId: action.templateId, range: selectedTemplate.range }
            : {
              kind: 'example', templateId: action.templateId, range: selectedTemplate.range,
              parameters: action.parameters,
            }
        })()
      releaseActionStillCurrent(sessionId, signal)
      dispatchReleaseRequest(sessionId, request)
    },
  }
  ctx.effect(() => ctx.provide('productReleaseExperience', releaseExperience), 'product-pipeline: release entry')
  ctx.effect(() => {
    const forgetEndedSessions = (): void => {
      const active = new Set(ctx.sessions.list.getSnapshot().ids)
      for (const sessionId of pendingReleaseRequests.keys()) {
        if (!active.has(sessionId)) pendingReleaseRequests.delete(sessionId)
      }
    }
    const dispose = ctx.sessions.list.subscribe(forgetEndedSessions)
    return () => {
      dispose()
      releaseServiceDisposed = true
      pendingReleaseRequests.clear()
      releaseHandlers.clear()
    }
  }, 'product-pipeline: release request routing')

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
    // tool switch) read the label from here.
    label: () => t('chip.label'),
    store,
    inject: (sessionId: SessionId) => ({
      ...listing,
      registerReleaseHandler: (handler: (request: ProductPipelineReleaseRequest) => void) => registerReleaseHandler(sessionId, handler),
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
      recordUiAction,
    }),
  }, ProductPipelineChip))
  startLogoRemoval(ctx)
}
