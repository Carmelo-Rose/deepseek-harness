/** Video composer controls, reverse-prompt handoff, and durable result cards. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { DirectVideoRequest, VideoJobId } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChatNode } from './VideoChatNode.tsx'
import { videoDefinition } from './video-definition.ts'
import { en, zh } from './locales.ts'
import { VideoChip } from './VideoChip.tsx'
import { VideoDock } from './VideoDock.tsx'
import { VideoUsePrompt } from './VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, createVideoStore } from './settings.ts'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'conversation', 'sessions', 'uiConversation', 'remote', 'remote.videoGeneration']

/**
 * Register the video composer, prompt handoff, and result card.
 * @param ctx - browser context with the Session and conversation services.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('generateVideo', { zh, en }), 'ui-generate-video: dictionaries')
  const store = createVideoStore()
  ctx.uiConversation.events.register(videoDefinition)
  const t = ctx.locale.bind('generateVideo')
  const activate = (sessionId: SessionId): void => { ctx.conversation.toolFocus.set(sessionId, VIDEO_TOOL_ID, { hidesModelSeat: true }) }
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: VIDEO_TOOL_ID, order: 45, locale: 'generateVideo', store,
    label: () => t('title'),
    inject: (sessionId: SessionId) => ({
      ...ctx.conversation.composerToolChip(sessionId),
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id, { hidesModelSeat: id === VIDEO_TOOL_ID }) },
      setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
      registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
        ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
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
    }),
  }, VideoChip))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: VIDEO_TOOL_ID, locale: 'generateVideo', store,
    inject: (sessionId: SessionId) => ctx.conversation.composerToolChip(sessionId),
  }, VideoDock))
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
    }),
  }, VideoChatNode))
}

export { GenerateVideoRow } from './GenerateVideoRow.tsx'
export { videoOf } from './meta.ts'
