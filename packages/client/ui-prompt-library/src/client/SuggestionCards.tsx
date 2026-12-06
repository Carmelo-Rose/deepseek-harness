/** Welcome cards for a blank session. One card from each prompt category. */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { heroSuggestions } from '../builtins.ts'
import type { PromptCategory } from '../builtins.ts'
import type { PromptKey } from './locales.ts'
import css from './SuggestionCards.module.css'

/** Locale key for one category label. */
function categoryKey(category: PromptCategory): PromptKey {
  return `category.${category}`
}

/** Injected action that writes a prompt into this session's composer. */
export interface SuggestionInjected {
  /**
   * Replace the composer draft with a prompt.
   * @param prompt - prompt text.
   */
  applyPrompt: (prompt: string) => void
}

/** Props of the welcome-card list. */
export type SuggestionCardsProps =
  PropsRuntime<'conversation.hero.suggestions'>
  & InjectFace<SuggestionInjected>
  & PropsLocale<'promptLibrary'>

/**
 * Render four prompt cards while the composer draft is empty.
 * @param props - session draft, the apply action, and localized category names.
 * @returns the card row, or nothing once the user has a draft.
 */
export function SuggestionCards({
  sessionId, useInput, applyPrompt, t,
}: SuggestionCardsProps) {
  const draft = useInput(state => state.draft)
  if (draft.trim() !== '') return null
  const cards = heroSuggestions(sessionId)
  return (
    <div className={css.row} role="group" aria-label={t('suggestions.aria')}>
      {cards.map(card => (
        <button
          key={card.id}
          type="button"
          className={css.card}
          onClick={() => { applyPrompt(card.prompt) }}
        >
          <span className={css.category}>{t(categoryKey(card.category))}</span>
          <span className={css.title}>{card.title}</span>
          <span className={css.description}>{card.description}</span>
        </button>
      ))}
    </div>
  )
}
