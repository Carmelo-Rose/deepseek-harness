/** Built-in chat prompts: a `/` menu group and welcome cards on a blank session. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { applyBuiltinPrompt } from './apply-prompt.ts'
import { de, en, es, fr, ja, pt, ru, zh, type PromptKey } from './locales.ts'
import { createPromptSource } from './source.ts'
import { SuggestionCards, type SuggestionInjected } from './SuggestionCards.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Welcome-card and slash-section copy for built-in prompts. */
    promptLibrary: PromptKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'promptLibrary'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'inputTriggers', 'sessions', 'conversation']

/**
 * Register the prompt slash source and the blank-session suggestion cards.
 * @param ctx - browser context with the composer and slash menu.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-prompt-library: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.inputTriggers.registerSource(createPromptSource(t)), 'ui-prompt-library: slash source')
  ctx.slots.inject('conversation.hero.suggestions', () => ctx.slots.register({
    name: 'conversation.hero.suggestions',
    id: 'prompt-library.suggestions',
    locale: NS,
    inject: (sessionId: SessionId): SuggestionInjected => ({
      applyPrompt: (prompt) => {
        const scope = ctx.sessions.scope(sessionId)
        if (scope === undefined) return
        applyBuiltinPrompt(ctx.conversation.input.for(scope), prompt)
      },
    }),
  }, SuggestionCards))
}
