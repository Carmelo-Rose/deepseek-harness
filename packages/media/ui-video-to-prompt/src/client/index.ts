/**
 * Browser entry that registers the video-to-prompt composer chip.
 * @module @deepseek-ai/dsh-ui-video-to-prompt/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { VideoToPromptChip } from './VideoToPromptChip.tsx'
import { VIDEO_TO_PROMPT_TOOL_ID } from './constants.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'

export type { VideoToPromptKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'videoToPrompt'

/** Services required by the browser video-to-prompt entry. */
export const inject = ['slots', 'conversation', 'locale', 'modelDirectories']

/**
 * Register the reverse-video composer chip; slot removal releases its remaining session focus.
 * @param ctx - browser client context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-video-to-prompt: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.input.left', () => {
    const sessions = new Set<SessionId>()
    const focus = ctx.conversation.toolFocus
    const unregister = ctx.slots.register({
      name: 'conversation.input.left',
      id: VIDEO_TO_PROMPT_TOOL_ID,
      /* jscpd:ignore-start -- Image and video reverse-prompt chips mirror one composer binding. */
      order: 51,
      locale: NS,
      label: () => t('chip.label'),
      inject: (sessionId: SessionId) => {
        const chip = ctx.conversation.composerToolChip(sessionId)
        return {
          ...chip,
          setFocus: (id: string | null) => {
            sessions.add(sessionId)
            focus.set(sessionId, id,
              id === VIDEO_TO_PROMPT_TOOL_ID ? { promptToolFeature: 'video_to_prompt' } : undefined)
          },
          hooks: {
            ...chip.hooks,
            modelDirectory: ctx.modelDirectories.directoryFor(sessionId).store,
          },
        }
      },
      /* jscpd:ignore-end */
    }, VideoToPromptChip)
    return () => {
      try {
        unregister()
      } finally {
        for (const sessionId of sessions) {
          if (focus.storeFor(sessionId).getSnapshot() === VIDEO_TO_PROMPT_TOOL_ID) focus.set(sessionId, null)
        }
        sessions.clear()
      }
    }
  })
}
