import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/**
 * Get a Session's stable snapshot store or create it with its initial value.
 * @param stores - Per-Session stores owned by one registry.
 * @param sessionId - Session whose store is requested.
 * @param initialValue - Value for a newly created store.
 * @returns The existing store or the new store for this Session.
 */
export function sessionSnapshotStore<T>(
  stores: Map<SessionId, SnapshotStore<T>>,
  sessionId: SessionId,
  initialValue: T,
): SnapshotStore<T> {
  const existing = stores.get(sessionId)
  if (existing !== undefined) return existing
  const created = createSnapshotStore(initialValue)
  stores.set(sessionId, created)
  return created
}
