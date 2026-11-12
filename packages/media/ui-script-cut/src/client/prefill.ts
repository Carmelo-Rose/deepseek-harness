/** Session-owned draft admission for script-cut sentence changes. */
import type { SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Outcome of filling the composer without submitting a message. */
export type PrefillResult = 'filled' | 'occupied' | 'unavailable'

/**
 * Fill an empty, editable composer without attachments or tool focus.
 * @param input - input belonging to the requesting session.
 * @param focusedTool - current composer tool selection.
 * @param text - generated request text.
 * @returns whether the draft was filled or existing input prevented it.
 */
export function prefillDraft(input: Pick<SessionInput, 'state' | 'setDraft'>, focusedTool: string | null, text: string): PrefillResult {
  const state = input.state.getSnapshot()
  if (state.draft !== '' || state.occurrences.length > 0 || state.phase !== 'plain'
    || state.attachmentIds.length !== 0
    || focusedTool !== null) return 'occupied'
  input.setDraft(text)
  return 'filled'
}
