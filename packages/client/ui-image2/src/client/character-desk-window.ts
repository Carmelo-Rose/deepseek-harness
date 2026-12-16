/** Open state for the in-workbench character desk. */

import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Whether the character desk is open above the composer. */
export const characterDeskWindow = createSnapshotStore(false)

/** Open or close the character desk. */
export function toggleCharacterDesk(): void {
  characterDeskWindow.set(!characterDeskWindow.getSnapshot())
}

/** Close the character desk. */
export function closeCharacterDesk(): void {
  characterDeskWindow.set(false)
}
