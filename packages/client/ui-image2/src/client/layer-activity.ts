/**
 * Session-local status for a layer split that has not yet become a conversation card.
 * Pending and failed rows stay on the main page; a committed stack replaces them.
 */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** One in-flight or failed layer split for a Session. */
export interface LayerSplitActivityItem {
  /** Identity of this attempt within the tab. */
  readonly id: number
  /** Whether the Host call is still running. */
  readonly phase: 'pending' | 'failed'
  /** Failure text. Empty while the split is running, or when the rejection carried none. */
  readonly message: string
}

/**
 * Own the pending and failed layer-split rows for every live Session.
 * @returns the per-Session snapshot and the operations that publish it.
 */
export function createLayerSplitActivities() {
  const sessions = new Map<SessionId, ReturnType<typeof createSnapshotStore<readonly LayerSplitActivityItem[]>>>()
  let next = 1
  const storeOf = (sessionId: SessionId) => {
    const existing = sessions.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<readonly LayerSplitActivityItem[]>([])
    sessions.set(sessionId, created)
    return created
  }
  return {
    /**
     * The attempts currently shown for one Session.
     * @param sessionId - Session whose rows the main page reads.
     * @returns a stable snapshot of that Session's attempts.
     */
    storeFor(sessionId: SessionId): ObservableSnapshot<readonly LayerSplitActivityItem[]> {
      return storeOf(sessionId)
    },
    /**
     * Show a pending row until `task` settles, then drop it or keep the failure.
     * @param sessionId - Session that owns the row.
     * @param task - the upload and Host call for this attempt.
     */
    track(sessionId: SessionId, task: () => Promise<unknown>): void {
      const id = next++
      const store = storeOf(sessionId)
      store.set([...store.getSnapshot(), { id, phase: 'pending', message: '' }])
      void task().then(
        () => { store.set(store.getSnapshot().filter(item => item.id !== id)) },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : ''
          store.set(store.getSnapshot().map(item => item.id === id ? { id, phase: 'failed', message } : item))
        },
      )
    },
    /**
     * Remove one failed row. A pending row is left alone.
     * @param sessionId - Session that owns the row.
     * @param id - attempt to dismiss.
     */
    dismiss(sessionId: SessionId, id: number): void {
      const store = storeOf(sessionId)
      store.set(store.getSnapshot().filter(item => item.id !== id || item.phase === 'pending'))
    },
  }
}
