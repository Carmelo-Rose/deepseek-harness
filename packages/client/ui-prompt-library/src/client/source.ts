/** Slash source for the built-in prompt catalog. */

import { rankByName } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InputTriggerSource, PickOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import {
  BUILTIN_PROMPTS, firstPlaceholder, promptById, promptBySlash,
} from '../builtins.ts'
import type { BuiltinPrompt } from '../builtins.ts'
import type { PromptKey } from './locales.ts'

/**
 * Text outcome for one prompt, selecting its first placeholder when it has one.
 * @param prompt - catalog entry.
 * @returns the insert outcome.
 */
export function promptOutcome(prompt: BuiltinPrompt): PickOutcome {
  const select = firstPlaceholder(prompt.prompt)
  return select === undefined ? { text: prompt.prompt } : { text: prompt.prompt, select }
}

/**
 * Build the `/` prompt source.
 * @param t - bound prompt-library translate. Category sections use it.
 * @returns the source. Menu pick and an exact token plus space insert the prompt.
 */
export function createPromptSource(t: (key: PromptKey) => string): InputTriggerSource {
  return {
    trigger: '/',
    name: 'prompts',
    order: 1,
    candidates(_session, { query }) {
      const ranked = rankByName(BUILTIN_PROMPTS.map(item => ({
        name: item.slash,
        label: item.title,
        description: item.description,
        section: t(`category.${item.category}`),
        value: item.id,
      })), query)
      return Promise.resolve(ranked)
    },
    onPick(pick) {
      if (pick.action === 'drill') return undefined
      const id = pick.candidate.value
      if (id === undefined) return undefined
      const prompt = promptById(id)
      return prompt === undefined ? undefined : promptOutcome(prompt)
    },
    matchSpace(_session, token) {
      if (!token.startsWith('/')) return undefined
      const prompt = promptBySlash(token.slice(1))
      return prompt === undefined ? undefined : promptOutcome(prompt)
    },
  }
}
