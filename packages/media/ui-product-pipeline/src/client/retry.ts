/** Failed-source retries use the ordinary composer and preserve existing drafts. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'

/**
 * Fill an empty, unoccupied composer without submitting another product job.
 * @param state - current draft, attachments, and composer phase.
 * @param toolFocus - current composer mode.
 * @param text - source-limited retry request.
 * @param input - draft and focus actions for the owning Session.
 * @returns whether the request was inserted or existing composer work was retained.
 */
export function prefillProductRetry(
  state: Pick<InputState, 'draft' | 'attachmentIds' | 'phase'>,
  toolFocus: string | null,
  text: string,
  input: { readonly setDraft: (text: string) => void; readonly focus: () => void },
): 'filled' | 'occupied' {
  if (state.draft.trim() !== '' || state.attachmentIds.length > 0 || state.phase !== 'plain' || toolFocus !== null) {
    input.focus()
    return 'occupied'
  }
  input.setDraft(text)
  input.focus()
  return 'filled'
}
