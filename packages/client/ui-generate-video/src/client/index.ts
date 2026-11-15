/** Video composer controls, Studio workbench, reverse-prompt handoff, and durable result cards. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-tool-generate-video/remote'
import type {
  DirectHatRemakeRequest, DirectVideoRequest, VideoJobId, VideoModelOption,
} from '@deepseek-ai/dsh-tool-generate-video/types'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChatNode } from './VideoChatNode.tsx'
import { videoDefinition } from './video-definition.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { VideoChip } from './VideoChip.tsx'
import { VideoUsePrompt } from './VideoUsePrompt.tsx'
import { VideoWorkbench } from './VideoWorkbench.tsx'
import { hatRemakeAttachments } from './hat-remake.ts'
import { VIDEO_TOOL_ID, createVideoStore } from './settings.ts'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'conversation', 'sessions', 'uiConversation', 'remote', 'remote.videoGeneration']

/**
 * Register the video Studio composer, workbench, prompt handoff, and result card.
 * @param ctx - browser context with the Session and conversation services.
 */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  ctx.effect(() => ctx.locale.register('generateVideo', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-generate-video: dictionaries')
  const store = createVideoStore()
  ctx.uiConversation.events.register(videoDefinition)
  const t = ctx.locale.bind('generateVideo')
  ctx.effect(
    () => ctx.conversation.toolFocus.registerMode?.(VIDEO_TOOL_ID, { hidesModelSeat: true, studioLayout: true }) ?? (() => {}),
    'ui-generate-video: studio focus defaults',
  )
  const activate = (sessionId: SessionId): void => {
    ctx.conversation.toolFocus.set(sessionId, VIDEO_TOOL_ID, { hidesModelSeat: true, studioLayout: true })
  }

  const videoModelsStore = createSnapshotStore<readonly VideoModelOption[]>([])
  let videoModelsLoaded = false
  const videoModels: ObservableSnapshot<readonly VideoModelOption[]> = {
    getSnapshot: () => videoModelsStore.getSnapshot(),
    subscribe: (listener) => {
      if (!videoModelsLoaded) {
        videoModelsLoaded = true
        const remoteVideo = ctx.remote?.videoGeneration as {
          models?: () => Promise<{ ok: boolean; value?: readonly VideoModelOption[] }>
        } | undefined
        const pending = remoteVideo?.models?.()
        if (pending !== undefined) {
          void pending.then((result) => {
            if (result.ok && Array.isArray(result.value) && result.value.length > 0) {
              videoModelsStore.set(result.value)
            }
          }).catch((catalogError) => {
            // Keep the composer fallback model when the Remote catalog is unreachable.
            void catalogError
          })
        }
      }
      return videoModelsStore.subscribe(listener)
    },
  }

  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left', id: VIDEO_TOOL_ID, order: 45, locale: 'generateVideo', store,
      label: () => t('chip.label'),
      tag: () => t('composer.beta'),
      inject: (sessionId: SessionId) => {
        const base = ctx.conversation.composerToolChip(sessionId)
        return {
          ...base,
          hooks: {
            ...base.hooks,
            videoModels,
          },
          setFocus: (id: string | null) => {
            ctx.conversation.toolFocus.set(
              sessionId,
              id,
              id === VIDEO_TOOL_ID ? { hidesModelSeat: true, studioLayout: true } : undefined,
            )
          },
          setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
          registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
            ctx.conversation.registerSubmitInterceptor(sessionId, async (request) => {
              if (request.composerFocus?.id === VIDEO_TOOL_ID
                && ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== VIDEO_TOOL_ID) {
                return { kind: 'error', text: t('submit.modeChanged') }
              }
              return interceptor(request)
            }),
          imageCount: (request: ComposerSubmitRequest) =>
            ctx.conversation.resolveDraftAttachments(request.attachmentIds).filter(item => item.kind === 'image').length,
          send: async (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'images'>, includeImages: boolean) => {
            const binding = ctx.sessions.binding(sessionId)
            if (binding === undefined) return { kind: 'error' as const, text: t('submit.unavailable') }
            const encoded = await ctx.conversation.serializeDraftAttachments(includeImages ? request.attachmentIds : [])
            const images = encoded.attachments.flatMap(part => part.type === 'image' ? [{
              mediaType: part.mediaType, data: part.data, ...(part.name === undefined ? {} : { name: part.name }),
            }] : [])
            binding.session.engage()
            const outcome = await ctx.remote.videoGeneration.generate({ ...args, sessionId, images })
            if (outcome.ok && outcome.value.ok) {
              for (const id of request.attachmentIds) ctx.conversation.releaseDraftAttachment(id)
            }
            return outcome.ok && outcome.value.ok ? { kind: 'success' as const } : { kind: 'error' as const, text: t('submit.failed') }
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
        }
      },
    }, VideoChip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release(VIDEO_TOOL_ID)
    }
  })

  ctx.slots.inject('conversation.input.workbench', () => ctx.slots.register({
    name: 'conversation.input.workbench',
    id: VIDEO_TOOL_ID,
    locale: 'generateVideo',
    store,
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
