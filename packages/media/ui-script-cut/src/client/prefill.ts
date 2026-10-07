/** Session-owned draft admission for script-cut creation and sentence changes. */
import type { SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Outcome of filling the composer without submitting a message. */
export type PrefillResult = 'filled' | 'occupied' | 'unavailable'

/**
 * Fill an empty, editable composer while retaining a creation video's attachment.
 * @param input - input belonging to the requesting session.
 * @param focusedTool - current composer tool selection.
 * @param text - generated request text.
 * @param withVideo - whether creation requires exactly one attached video.
 * @param creation - whether the script-cut chip may hold tool focus.
 * @returns whether the draft was filled or existing input prevented it.
 */
export function prefillDraft(input: Pick<SessionInput, 'state' | 'setDraft'>, focusedTool: string | null, text: string, withVideo: boolean, creation: boolean): PrefillResult {
  const state = input.state.getSnapshot()
  if (state.draft !== '' || state.occurrences.length > 0 || state.phase !== 'plain'
    || state.attachmentIds.length !== (withVideo ? 1 : 0)
    || (focusedTool !== null && (!creation || focusedTool !== 'script-cut'))) return 'occupied'
  input.setDraft(text)
  return 'filled'
}
