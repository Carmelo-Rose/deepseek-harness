/** Video composer controls, Studio workbench, reverse-prompt handoff, and durable result cards. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-tool-generate-video/remote'
import type {
  DirectVideoRequest, VideoJobId, VideoModelOption,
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
  const videoModels: ObservableSnapshot<readonly VideoModelOption[]> = {
    getSnapshot: () => videoModelsStore.getSnapshot(),
    subscribe: (listener) => videoModelsStore.subscribe(listener),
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
              const focused = ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() === VIDEO_TOOL_ID
              if (request.composerFocus?.id === VIDEO_TOOL_ID && !focused) {
                return { kind: 'error', text: t('submit.modeChanged') }
              }
              if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) {
                return interceptor(request)
              }
              if (!focused) return interceptor(request)
              const outcome = await interceptor(request)
              if (outcome === null || outcome.kind === 'success') {
                return { kind: 'error', text: t('preview.cannotGenerate') }
              }
              return outcome
            }),
          imageCount: (request: ComposerSubmitRequest) =>
            ctx.conversation.resolveDraftAttachments(request.attachmentIds).filter(item => item.kind === 'image').length,
          send: async (
            _request: ComposerSubmitRequest,
            _args: Omit<DirectVideoRequest, 'sessionId' | 'images'>,
            _includeImages: boolean,
          ) => ({ kind: 'error' as const, text: t('preview.cannotGenerate') }),
          remake: async (_request: ComposerSubmitRequest, _notes: string) => (
            { kind: 'error' as const, text: t('preview.cannotGenerate') }
          ),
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
