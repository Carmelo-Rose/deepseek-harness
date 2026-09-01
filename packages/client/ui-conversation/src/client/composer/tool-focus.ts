/**
 * Composer tool focus: which composer tool plugin currently owns the input.
 *
 * The tool row shows one chip per registered `conversation.input.left` entry
 * until a plugin takes focus; from then on the row shows that entry alone,
 * so a mode's own controls have the width they need. At most one entry holds
 * focus per session. The composer cannot import the plugins that would know
 * — the dependency runs plugin -> ui-conversation, never back — so an entry
 * pushes its own id here and InputBar reads its session's store.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Registry face composer tool plugins reach through `ctx.conversation.toolFocus`. */
export interface ComposerToolFocus {
  /**
   * Take or release this session's composer tool focus.
   * @param sessionId - the session whose composer tool row is affected.
   * @param id - the requesting entry's `conversation.input.left` id, or null to release.
   */
  set(sessionId: SessionId, id: string | null): void
  /**
   * The store InputBar subscribes to for one session.
   * @param sessionId - the session to observe.
   */
  storeFor(sessionId: SessionId): SnapshotStore<string | null>
  /**
   * Drop one session's store.
   * @param sessionId - the session being torn down.
   */
  forget(sessionId: SessionId): void
}

/** Per-session composer tool focus registry (one instance per plugin fiber). */
export class ComposerToolFocusRegistry implements ComposerToolFocus {
  private readonly stores = new Map<SessionId, SnapshotStore<string | null>>()

  /** @inheritdoc */
  set(sessionId: SessionId, id: string | null): void {
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() === id) return
    store.set(id)
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<string | null> {
    const existing = this.stores.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<string | null>(null)
    this.stores.set(sessionId, created)
    return created
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
  }
}
