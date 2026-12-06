/**
 * Browser entry that registers the image-to-prompt composer chip.
 * @module @deepseek-ai/dsh-ui-image-to-prompt/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { ImageToPromptChip } from './ImageToPromptChip.tsx'
import { IMAGE_TO_PROMPT_TOOL_ID } from './constants.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { resolveImageToPromptFeature } from './match.ts'

export type { ImageToPromptKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'imageToPrompt'

/** Services required by the browser image-to-prompt entry. */
export const inject = ['slots', 'conversation', 'locale']

/**
 * Register the reverse-prompt composer chip; slot removal releases its remaining session focus.
 * @param ctx - browser client context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-image-to-prompt: dictionaries')
  ctx.effect(
    () => ctx.conversation.registerPromptToolFeatureResolver(resolveImageToPromptFeature),
    'ui-image-to-prompt: auto tool feature',
  )
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.input.left', () => {
    const sessions = new Set<SessionId>()
    const focus = ctx.conversation.toolFocus
    const unregister = ctx.slots.register({
      name: 'conversation.input.left',
      id: IMAGE_TO_PROMPT_TOOL_ID,
      /* jscpd:ignore-start -- Image and video reverse-prompt chips mirror one composer binding. */
      order: 50,
      locale: NS,
      label: () => t('chip.label'),
      inject: (sessionId: SessionId) => ({
        ...ctx.conversation.composerToolChip(sessionId),
        setFocus: (id: string | null) => {
          sessions.add(sessionId)
          focus.set(sessionId, id,
            id === IMAGE_TO_PROMPT_TOOL_ID ? { promptToolFeature: 'image_to_prompt' } : undefined)
        },
      }),
      /* jscpd:ignore-end */
    }, ImageToPromptChip)
    return () => {
      try {
        unregister()
      } finally {
        for (const sessionId of sessions) {
          if (focus.storeFor(sessionId).getSnapshot() === IMAGE_TO_PROMPT_TOOL_ID) focus.set(sessionId, null)
        }
        sessions.clear()
      }
    }
  })
}
