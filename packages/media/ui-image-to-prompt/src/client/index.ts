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
import { en, zh } from './locales.ts'

export type { ImageToPromptKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'imageToPrompt'

/** Services required by the browser image-to-prompt entry. */
export const inject = ['slots', 'conversation', 'locale']

/**
 * Register the reverse-prompt composer chip.
 * @param ctx - browser client context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-image-to-prompt: dictionaries')
  const t = ctx.locale.bind(NS)
  const toolRoster = ctx.conversation.composerToolRoster()
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: IMAGE_TO_PROMPT_TOOL_ID,
    order: 50,
    locale: NS,
    label: () => t('chip.label'),
    inject: (sessionId: SessionId) => ({
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
    }),
  }, ImageToPromptChip))
}
