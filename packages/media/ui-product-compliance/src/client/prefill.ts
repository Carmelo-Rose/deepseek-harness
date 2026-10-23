/** Follow-up insertion preserves all existing composer work. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'

/**
 * Insert a question only into an empty, plain composer with no other tool selected.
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
  if (state.draft !== '' || state.attachmentIds.length > 0 || state.phase !== 'plain'
    || (toolFocus !== null && toolFocus !== 'product-compliance')) {
    input.focus()
    return 'occupied'
  }
  input.setDraft(text)
  input.focus()
  return 'filled'
}
