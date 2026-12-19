/** Video composer controls, reverse-prompt handoff, and durable result cards. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-tool-generate-video/remote'
import type { DirectVideoInput, DirectVideoRequest, VideoJobId, VideoModelCatalog } from '@deepseek-ai/dsh-tool-generate-video/types'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { VideoMaterialSelection } from './VideoChip.tsx'
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChatNode } from './VideoChatNode.tsx'
import { videoDefinition } from './video-definition.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { VideoChip } from './VideoChip.tsx'
import { VideoUsePrompt } from './VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, createVideoStore } from './settings.ts'
import { GENERATE_VIDEO_REFERENCE_SOURCE, citedReferenceVideo, createVideoReferenceSource } from './video-reference-source.ts'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'conversation', 'sessions', 'uiConversation', 'inputTriggers', 'remote', 'remote.videoGeneration', 'resources']

/** Controls for an alternate action menu on the active video chip. */
export interface VideoGenerationIdentityOwner {
  readonly label: string
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  /** Restore the generation mode after an optional video action exits. */
  readonly onReturn: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    /** Enabled video model capabilities for this connection. */
    'video-models': VideoModelCatalog
  }
  interface SlotMap {
    /** Optional action menu anchored to the active video generation identity chip. */
    'conversation.video-generation.identity': { kind: 'chain'; scope: 'session'; owner: VideoGenerationIdentityOwner }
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
  for (const kind of ['image', 'video'] as const) {
    ctx.effect(() => ctx.inputTriggers.registerSource(createVideoReferenceSource({
      focused: sessionId => ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() === VIDEO_TOOL_ID,
      attachments: (sessionId) => {
        const actx = ctx.sessions.scope(sessionId)
        if (actx === undefined) return []
        return ctx.conversation.resolveDraftAttachments(ctx.conversation.input.for(actx).state.getSnapshot().attachmentIds)
      },
      attachment: id => ctx.conversation.resolveDraftAttachments([id as DraftAttachmentId])[0],
      group: () => t(kind === 'image' ? 'mention.imageGroup' : 'mention.group'),
      hint: () => t(kind === 'image' ? 'mention.imageHint' : 'mention.hint'),
      missing: () => t(kind === 'image' ? 'mention.imageMissing' : 'mention.missing'),
    }, kind)), `ui-generate-video: @${kind} references`)
  }
  const activate = (sessionId: SessionId): void => { ctx.conversation.toolFocus.set(sessionId, VIDEO_TOOL_ID, { hidesModelSeat: true }) }
  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left', id: VIDEO_TOOL_ID, order: 45, locale: 'generateVideo', store,
      children: { 'conversation.video-generation.identity': { kind: 'chain', scope: 'session' } },
      label: () => t('chip.label'),
      inject: (sessionId: SessionId) => ({
        ...ctx.conversation.composerToolChip(sessionId),
        setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id, { hidesModelSeat: id === VIDEO_TOOL_ID }) },
        setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
        setPresentation: (presentation: Parameters<typeof ctx.conversation.attachmentPresentation.set>[1]) => {
          ctx.conversation.attachmentPresentation.set(sessionId, presentation)
        },
        registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
          ctx.conversation.registerSubmitInterceptor(sessionId, async (request) => {
            if (request.composerFocus?.id === VIDEO_TOOL_ID
              && ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== VIDEO_TOOL_ID) {
              return { kind: 'error', text: t('submit.modeChanged') }
            }
            return interceptor(request)
          }),
        reloadModels,
        send: async (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => {
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) return { kind: 'error' as const, text: t('submit.unavailable') }
          const attachments = ctx.conversation.resolveDraftAttachments(request.attachmentIds)
          const files = attachments.filter(item => item.kind === 'file')
          const loneReference = files.length === 1 && files[0] !== undefined && /\.mp4$/iu.test(files[0].file.name)
          const inputMode = materials.inputMode === 'references' && materials.acceptsReferenceVideo && loneReference
            ? 'video-reference' : materials.inputMode
          if (inputMode !== 'frames' && (inputMode !== 'references' || materials.useImages)
            && attachments.length - files.length > materials.maxImages) return { kind: 'error' as const, text: t('materials.tooManyImages', { n: materials.maxImages }) }
          if (inputMode !== 'video-reference' && files.length > 0) return { kind: 'error' as const, text: t('submit.imagesOnly') }
          if (inputMode === 'video-reference') {
            const cited = citedReferenceVideo(
              attachments,
              request.references.filter(item => item.source === GENERATE_VIDEO_REFERENCE_SOURCE),
            )
            if (!cited.ok) {
              let text: string
              if (cited.reason === 'missing') text = t('mention.missing')
              else if (cited.reason === 'extra') text = t('mention.one')
              else text = t('materials.videoRequired')
              return { kind: 'error' as const, text }
            }
          }
          if (inputMode !== 'references' && materials.audioUrls.trim()) return { kind: 'error' as const, text: t('materials.exclusive') }
          if (inputMode === 'frames' && (attachments.length !== 2 || materials.firstFrameIndex === materials.lastFrameIndex
            || !attachments[materials.firstFrameIndex] || !attachments[materials.lastFrameIndex])) {
            return { kind: 'error' as const, text: t('materials.framesRequired') }
          }
          try {
            const ids = inputMode === 'references' && !materials.useImages ? [] : request.attachmentIds
            const encoded = await ctx.conversation.serializeDraftAttachments(ids)
            if (request.signal.aborted || ctx.sessions.binding(sessionId) !== binding) return { kind: 'error' as const, text: t('submit.unavailable') }
            const images = encoded.attachments.flatMap((part) => {
              if (part.type !== 'image') return []
              const name = part.name === undefined ? {} : { name: part.name }
              return [{ mediaType: part.mediaType, data: part.data, ...name }]
            })
            let input: DirectVideoInput
            if (inputMode === 'frames') {
              const firstFrame = images[materials.firstFrameIndex]
              const lastFrame = images[materials.lastFrameIndex]
              if (firstFrame === undefined || lastFrame === undefined) return { kind: 'error' as const, text: t('materials.framesRequired') }
              input = { kind: 'frames', firstFrame, lastFrame }
            } else if (inputMode === 'video-reference') {
              const source = encoded.attachments.find(part => part.type === 'file')
              if (source?.type !== 'file') return { kind: 'error' as const, text: t('materials.videoRequired') }
              input = { kind: 'video-reference', images, videoReceiptId: source.receiptId as Extract<DirectVideoInput, { kind: 'video-reference' }>['videoReceiptId'],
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
      }),
    }, VideoChip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release(VIDEO_TOOL_ID)
    }
  })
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
        if (!result.ok || !result.value.ok) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(t('stopFailed'))
      },
      recordUiAction,
    }),
  }, VideoChatNode))
}

export { GenerateVideoRow } from './GenerateVideoRow.tsx'
export { videoOf } from './meta.ts'
