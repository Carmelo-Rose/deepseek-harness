/** Follow-up insertion preserves all existing composer work. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { COMPLIANCE_USER_PROMPT_PREFIX } from './prompt.ts'

/**
 * Insert a question into an empty composer or untouched inspection prefix, preserving other drafts and tools.
 * @param state - current composer snapshot read at the time of the click.
 * @param toolFocus - currently engaged tool, or null.
 * @param text - report-aware follow-up.
 * @param input - ordinary composer actions.
 * @returns whether the question was inserted or existing work was retained.
 */
export function prefillQuestion(
  state: Pick<InputState, 'draft' | 'attachmentIds' | 'phase'>,
  toolFocus: string | null,
  text: string,
  input: { readonly setDraft: (text: string) => void; readonly focus: () => void },
): 'filled' | 'occupied' {
  const empty = state.draft.trim() === ''
    || (toolFocus === 'product-compliance' && state.draft.trim() === COMPLIANCE_USER_PROMPT_PREFIX)
  if (!empty || state.attachmentIds.length > 0 || state.phase !== 'plain'
    || (toolFocus !== null && toolFocus !== 'product-compliance')) {
    input.focus()
    return 'occupied'
  }
  input.setDraft(text)
  input.focus()
  return 'filled'
}
