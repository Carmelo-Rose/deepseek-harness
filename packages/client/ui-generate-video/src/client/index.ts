/** Video Studio composer controls and workbench, reverse-prompt handoff, and durable result cards. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-tool-generate-video/remote'
import type { DirectHatRemakeRequest, DirectVideoInput, DirectVideoRequest, VideoJobId, VideoModelCatalog } from '@deepseek-ai/dsh-tool-generate-video/types'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { VideoMaterialCheck, VideoMaterialSelection } from './VideoChip.tsx'
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChatNode } from './VideoChatNode.tsx'
import { videoDefinition } from './video-definition.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { VideoChip } from './VideoChip.tsx'
import { VideoWorkbench } from './VideoWorkbench.tsx'
import { VideoUsePrompt } from './VideoUsePrompt.tsx'
import { hatRemakeAttachments } from './hat-remake.ts'
import { VIDEO_GENERATION_ENABLED, VIDEO_TOOL_ID, createVideoStore } from './settings.ts'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'conversation', 'sessions', 'uiConversation', 'remote', 'remote.videoGeneration', 'resources']

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Enabled video model capabilities for this connection. */
    'video-models': VideoModelCatalog
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The current connection could not read its video model catalog. */
    'video/catalog-unavailable': Record<string, never>
  }
}

/**
 * Register the video composer, prompt handoff, and result card.
 * @param ctx - browser context with the Session and conversation services.
 */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  ctx.effect(() => ctx.locale.register('generateVideo', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-generate-video: dictionaries')
  const store = createVideoStore()
  const provider: ResourceProvider<'video-models'> = {
    protocol: 'video-models',
    async *open(_address, { signal }) {
      try {
        const result = await ctx.remote.videoGeneration.models()
        if (!signal.aborted) yield result
      } catch (error) {
        if (!signal.aborted) yield { ok: false as const, error: new RemoteError('video/catalog-unavailable', String(error), {}) }
      }
    },
  }
  let unregisterModels: (() => void) | undefined
  ctx.effect(() => {
    unregisterModels = ctx.resources.register(provider)
    return () => { unregisterModels?.(); unregisterModels = undefined }
  }, 'ui-generate-video: model catalog')
  const reloadModels = (): void => {
    if (unregisterModels === undefined) return
    unregisterModels()
    unregisterModels = ctx.resources.register(provider)
  }
  ctx.on('connection/reset', reloadModels)
  ctx.uiConversation.events.register(videoDefinition)
  const t = ctx.locale.bind('generateVideo')
  const focusOptions = { hidesModelSeat: true, studioLayout: true } as const
  ctx.effect(() => ctx.conversation.toolFocus.registerMode(VIDEO_TOOL_ID, focusOptions), 'ui-generate-video: studio focus defaults')
  const activate = (sessionId: SessionId): void => { ctx.conversation.toolFocus.set(sessionId, VIDEO_TOOL_ID, focusOptions) }
  const checkMaterials = (request: ComposerSubmitRequest, materials: VideoMaterialSelection | 'hat'): VideoMaterialCheck => {
    const attachments = ctx.conversation.resolveDraftAttachments(request.attachmentIds)
    const files = attachments.filter(item => item.kind === 'file')
    const images = attachments.length - files.length
    if (materials === 'hat') {
      const selected = hatRemakeAttachments(attachments)
      if (!selected.ok) return { ok: false, text: t(selected.error === 'videoType' ? 'submit.hatVideoType' : 'submit.hatRoles') }
      return { ok: true, images, files: files.length }
    }
    if (materials.inputMode !== 'frames' && (materials.inputMode !== 'references' || materials.useImages)
      && images > materials.maxImages) return { ok: false, text: t('materials.tooManyImages', { n: materials.maxImages }) }
    if (materials.inputMode !== 'video-reference' && files.length > 0) return { ok: false, text: t('submit.imagesOnly') }
    if (materials.inputMode === 'video-reference' && (files.length !== 1 || !files[0] || !/\.mp4$/iu.test(files[0].file.name))) {
      return { ok: false, text: t('materials.videoRequired') }
    }
    if (materials.inputMode === 'frames' && (attachments.length !== 2 || materials.firstFrameIndex === materials.lastFrameIndex
      || !attachments[materials.firstFrameIndex] || !attachments[materials.lastFrameIndex])) {
      return { ok: false, text: t('materials.framesRequired') }
    }
    return { ok: true, images, files: files.length }
  }
  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left', id: VIDEO_TOOL_ID, order: 45, locale: 'generateVideo', store,
      label: () => t('chip.label'),
      tag: () => t('composer.beta'),
      inject: (sessionId: SessionId) => ({
        ...ctx.conversation.composerToolChip(sessionId),
        setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id, id === VIDEO_TOOL_ID ? focusOptions : undefined) },
        setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
        registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
          ctx.conversation.registerSubmitInterceptor(sessionId, async (request) => {
            if (request.composerFocus?.id === VIDEO_TOOL_ID
              && ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== VIDEO_TOOL_ID) {
              return { kind: 'error', text: t('submit.modeChanged') }
            }
            return interceptor(request)
          }),
        reloadModels,
        generationEnabled: VIDEO_GENERATION_ENABLED,
        checkMaterials: (request: ComposerSubmitRequest, materials: VideoMaterialSelection | 'hat') => checkMaterials(request, materials),
        send: async (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => {
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) return { kind: 'error' as const, text: t('submit.unavailable') }
          const checked = checkMaterials(request, materials)
          if (!checked.ok) return { kind: 'error' as const, text: checked.text }
          try {
            const ids = materials.inputMode === 'references' && !materials.useImages ? [] : request.attachmentIds
            const encoded = await ctx.conversation.serializeDraftAttachments(ids)
            if (request.signal.aborted || ctx.sessions.binding(sessionId) !== binding) return { kind: 'error' as const, text: t('submit.unavailable') }
            const images = encoded.attachments.flatMap(part => part.type === 'image' ? [{
              mediaType: part.mediaType, data: part.data, ...(part.name === undefined ? {} : { name: part.name }),
            }] : [])
            let input: DirectVideoInput
            if (materials.inputMode === 'frames') {
              const firstFrame = images[materials.firstFrameIndex]
              const lastFrame = images[materials.lastFrameIndex]
              if (firstFrame === undefined || lastFrame === undefined) return { kind: 'error' as const, text: t('materials.framesRequired') }
              input = { kind: 'frames', firstFrame, lastFrame }
            } else if (materials.inputMode === 'video-reference') {
              const source = encoded.attachments.find(part => part.type === 'file')
              if (source?.type !== 'file') return { kind: 'error' as const, text: t('materials.videoRequired') }
              input = { kind: 'video-reference', images, videoReceiptId: source.receiptId as DirectHatRemakeRequest['sourceReceiptId'],
                startSeconds: materials.startSeconds, requireAudio: materials.requireAudio }
            } else input = { kind: 'references', images, audioUrls: materials.audioUrls.split(/\r?\n/u).map(value => value.trim()).filter(Boolean) }
            binding.session.engage()
            const outcome = await ctx.remote.videoGeneration.generate({ ...args, sessionId, input })
            if (!outcome.ok || !outcome.value.ok) return { kind: 'error' as const, text: t('submit.failed') }
            const job = outcome.value.value
            if (job.status !== 'succeeded') return { kind: 'error' as const, text: job.status === 'failed' ? job.error : t('stoppedHint') }
            for (const id of request.attachmentIds) ctx.conversation.releaseDraftAttachment(id)
            return { kind: 'success' as const }
          } catch {
            return { kind: 'error' as const, text: t('submit.failed') }
          }
        },
        remake: async (request: ComposerSubmitRequest, notes: string) => {
          if (ctx.sessions.binding(sessionId) === undefined) return { kind: 'error' as const, text: t('submit.unavailable') }
          if (notes.length > 2000) return { kind: 'error' as const, text: t('submit.hatNotesLimit') }
          const selected = hatRemakeAttachments(ctx.conversation.resolveDraftAttachments(request.attachmentIds))
          if (!selected.ok) {
            return { kind: 'error' as const, text: t(selected.error === 'videoType' ? 'submit.hatVideoType' : 'submit.hatRoles') }
          }
          let serialized: Awaited<ReturnType<typeof ctx.conversation.serializeDraftAttachments>>
          try {
            serialized = await ctx.conversation.serializeDraftAttachments(request.attachmentIds)
          } catch {
            return { kind: 'error' as const, text: t('submit.hatUpload') }
          }
          const product = serialized.attachments.find(part => part.type === 'image')
          const source = serialized.attachments.find(part => part.type === 'file')
          if (product?.type !== 'image' || source?.type !== 'file') {
            return { kind: 'error' as const, text: t('submit.hatRoles') }
          }
          const input: DirectHatRemakeRequest = {
            productImage: {
              mediaType: product.mediaType,
              data: product.data,
              ...(product.name === undefined ? {} : { name: product.name }),
            },
            sourceReceiptId: source.receiptId as DirectHatRemakeRequest['sourceReceiptId'],
            notes,
            startSeconds: 0,
          }
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) return { kind: 'error' as const, text: t('submit.unavailable') }
          binding.session.engage()
          try {
            const outcome = await ctx.remote.videoGeneration.remake(sessionId, input)
            if (!outcome.ok) return { kind: 'error' as const, text: outcome.error.message }
            if (!outcome.value.ok) return { kind: 'error' as const, text: t('submit.unavailable') }
            const job = outcome.value.value
            if (job.status !== 'succeeded') {
              return { kind: 'error' as const, text: job.status === 'failed' ? job.error : t('submit.hatStopped') }
            }
            for (const id of request.attachmentIds) ctx.conversation.releaseDraftAttachment(id)
            return { kind: 'success' as const }
          } catch (error) {
            return { kind: 'error' as const, text: error instanceof Error ? error.message : String(error) }
          }
        },
      }),
    }, VideoChip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release(VIDEO_TOOL_ID)
    }
  })
  ctx.slots.inject('conversation.input.workbench', () => ctx.slots.register({
    name: 'conversation.input.workbench', id: VIDEO_TOOL_ID, locale: 'generateVideo', store,
  }, VideoWorkbench))
  ctx.slots.inject('tool.call.videoPrompt.actions', () => ctx.slots.register({
    name: 'tool.call.videoPrompt.actions', id: VIDEO_TOOL_ID, locale: 'generateVideo',
    inject: (sessionId: SessionId) => ({ activate: () => { activate(sessionId) } }),
  }, VideoUsePrompt))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'generated-video',
    locale: 'generateVideo',
    store,
    inject: (sessionId: SessionId) => ({
      activate: () => { activate(sessionId) },
      cancel: async (jobId: VideoJobId): Promise<void> => {
        const result = await ctx.remote.videoGeneration.cancel({ sessionId, jobId })
        if (!result.ok || !result.value.ok) throw new Error(t('stopFailed'))
      },
      recordUiAction,
    }),
  }, VideoChatNode))
}

export { GenerateVideoRow } from './GenerateVideoRow.tsx'
export { videoOf } from './meta.ts'
