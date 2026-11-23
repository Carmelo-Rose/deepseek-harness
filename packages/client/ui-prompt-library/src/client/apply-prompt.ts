/** Write one built-in prompt into a session composer and select its placeholder. */

import { firstPlaceholder } from '../builtins.ts'

/** Composer operations a prompt insert uses. */
export interface PromptDraftInput {
  readonly state: { getSnapshot(): { readonly phase: string } }
  /** Replace the draft. @param text - prompt text. */
  setDraft: (text: string) => void
  /**
   * Select a detect range.
   * @param start - inclusive offset.
   * @param end - exclusive offset.
   * @returns whether the range mapped.
   */
  selectSpan: (start: number, end: number) => boolean
  /** Return focus to the composer. */
  focus: () => void
}

/**
 * Replace the composer draft with a prompt and select its first placeholder.
 * Busy admission phases leave the draft unchanged.
 * @param input - session composer.
 * @param prompt - prompt text.
 * @returns whether the draft accepted the prompt.
 */
export function applyBuiltinPrompt(input: PromptDraftInput, prompt: string): boolean {
  const phase = input.state.getSnapshot().phase
  if (phase !== 'plain' && phase !== 'claimed') return false
  input.setDraft(prompt)
  const range = firstPlaceholder(prompt)
  if (range !== undefined) input.selectSpan(range.start, range.end)
  input.focus()
  return true
}
