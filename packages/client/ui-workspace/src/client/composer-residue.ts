/**
 * Whether a session still holds an unsent composer draft or a focused tool.
 * The key strings match ui-conversation. This package does not import it at runtime.
 */

/** Persisted conversation store prefix. The key is `${prefix}.${sessionId}`. */
const CONVERSATION_STORAGE_PREFIX = 'dsh.conversation'

/** Persisted composer tool-focus prefix. The key is `${prefix}.${sessionId}`. */
const TOOL_FOCUS_STORAGE_PREFIX = 'dsh.conversation.toolFocus.v1'

/**
 * Report whether the session's composer still has text, a reference, or a tool mode.
 * Whitespace alone is not residue. Missing storage counts as empty.
 * @param sessionId - the session whose composer storage is inspected.
 * @returns true when a new session should leave this one in place.
 */
export function composerOccupied(sessionId: string): boolean {
  if (typeof localStorage === 'undefined') return false
  return draftOccupied(sessionId) || toolFocusOccupied(sessionId)
}

/** @param sessionId - the session whose draft record is inspected. */
function draftOccupied(sessionId: string): boolean {
  try {
    const raw = localStorage.getItem(`${CONVERSATION_STORAGE_PREFIX}.${sessionId}`)
    if (raw === null) return false
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null || !('draft' in stored)) return false
    return draftHasResidue(stored.draft)
  } catch (error: unknown) {
    void error
    return false
  }
}

/** @param draft - the persisted `draft` field, a string or a snapshot object. */
function draftHasResidue(draft: unknown): boolean {
  if (typeof draft === 'string') return draft.trim() !== ''
  if (typeof draft !== 'object' || draft === null) return false
  if ('text' in draft && typeof draft.text === 'string' && draft.text.trim() !== '') return true
  return 'references' in draft && Array.isArray(draft.references) && draft.references.length > 0
}

/** @param sessionId - the session whose tool-focus record is inspected. */
function toolFocusOccupied(sessionId: string): boolean {
  try {
    const raw = localStorage.getItem(`${TOOL_FOCUS_STORAGE_PREFIX}.${sessionId}`)
    if (raw === null) return false
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null || !('id' in stored)) return false
    return typeof stored.id === 'string' && stored.id !== ''
  } catch (error: unknown) {
    void error
    return false
  }
}
