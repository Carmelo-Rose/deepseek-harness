/** Open state for the in-workbench character desk. The desk belongs to one session. */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Session that owns the open desk. Null while the desk is closed. */
export const characterDeskWindow = createSnapshotStore<SessionId | null>(null)

/**
 * Open the desk for this session, or close it when this session already owns it.
 * @param sessionId - session whose More menu was used.
 */
export function toggleCharacterDesk(sessionId: SessionId): void {
  characterDeskWindow.set(characterDeskWindow.getSnapshot() === sessionId ? null : sessionId)
}

/** Close the character desk. */
export function closeCharacterDesk(): void {
  characterDeskWindow.set(null)
}
