/**
 * Chip activations the blank-session home can invoke. A composer tool
 * registers the same function its chip button uses; the home never
 * imports that tool.
 */

import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionSnapshotStore } from './session-store.ts'

const NO_STARTERS: readonly string[] = []

/** Session-scoped chip activations for home starter actions. */
class StarterActivationRegistry {
  private readonly activations = new Map<SessionId, Map<string, () => void>>()
  private readonly stores = new Map<SessionId, SnapshotStore<readonly string[]>>()

  /**
   * Record one tool's chip activation for this session.
   * A newer registration for the same id replaces the previous function.
   * @param sessionId - the session whose home lists the action.
   * @param id - composer tool id.
   * @param activate - the chip's own activation.
   * @returns a disposer that removes this registration when it is still current.
   */
  register(sessionId: SessionId, id: string, activate: () => void): () => void {
    const map = this.activations.get(sessionId) ?? new Map<string, () => void>()
    this.activations.set(sessionId, map)
    map.set(id, activate)
    this.publish(sessionId)
    return () => {
      if (map.get(id) !== activate) return
      map.delete(id)
      this.publish(sessionId)
    }
  }

  /**
   * Run the activation registered for one tool.
   * @param sessionId - the session that owns the activation.
   * @param id - composer tool id.
   */
  invoke(sessionId: SessionId, id: string): void {
    this.activations.get(sessionId)?.get(id)?.()
  }

  /**
   * Tool ids that currently have an activation, in registration order.
   * @param sessionId - the session to observe.
   * @returns a store whose snapshot changes only when membership changes.
   */
  idsFor(sessionId: SessionId): SnapshotStore<readonly string[]> {
    return sessionSnapshotStore(this.stores, sessionId, NO_STARTERS)
  }

  /**
   * Drop one session's activations and id store.
   * @param sessionId - the session being torn down.
   */
  forget(sessionId: SessionId): void {
    this.activations.delete(sessionId)
    this.stores.delete(sessionId)
  }

  private publish(sessionId: SessionId): void {
    const ids = [...(this.activations.get(sessionId)?.keys() ?? [])]
    const store = this.idsFor(sessionId)
    const current = store.getSnapshot()
    if (current.length === ids.length && current.every((id, index) => id === ids[index])) return
    store.set(ids)
  }
}

/** Process-wide registry. Chips and the home share it inside one page. */
export const starterActivations = new StarterActivationRegistry()
